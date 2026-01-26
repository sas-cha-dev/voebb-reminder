import {Browser, BrowserContext, Page} from "puppeteer";

enum Renewable {
    NOT_YET = "not_yet",
    YES = "yes",
    NO = "no",
    UNKNOWN = "unknown",
}

type Borrow = {
    timeToReturn: Date,
    library: string,
    title: string,
    author: string,
    id: string,
    category: string,
    rawHint: string,
    renewals: number,
    renewable: Renewable,
}

export class VoebbAPI {

    protected browser: Browser;
    protected url: string;
    protected context: BrowserContext | null = null;
    protected page: Page | null = null;
    protected username: string;
    protected pw: string;

    constructor(browser: Browser, username: string, pw: string, url = "https://voebb.de/") {
        this.browser = browser;
        this.url = url;
        this.username = username;
        this.pw = pw;
    }

    get host(): string {
        return new URL(this.url).host;
    }

    async init() {
        if (this.isActive()) {
            console.warn("Restart voebb instance");
            await this.destroy();
        }

        this.context = await this.browser.createBrowserContext();
        if (!this.context)
            throw new Error("Could not initialize Voebb");
        this.page = await this.context.newPage();
        if (!this.page)
            throw new Error("Page not found!");

        this.page.setDefaultTimeout(5000);
    }

    async destroy() {
        await this.context?.close();
        this.context = null;
        await this.page?.close();
        this.page = null;
    }

    protected isActive(): boolean {
        return !!this.context && !!this.page && !this.page.isClosed();
    }

    ///////////////////////////////////////////////
    //                 Interaction
    ///////////////////////////////////////////////

    async login() {
        if (!this.isActive()) {
            throw new Error("Cannot login. Browser inactive!");
        }

        const res = await this.page?.goto(this.url, {
            waitUntil: "domcontentloaded",
            timeout: 5000,
        });
        if (!res || !res.ok) {
            throw new Error("Could not go to main page.");
        }

        // wait for login-page button to occur
        const loginButtonLocator = this.page?.locator(".nav-konto a");

        await loginButtonLocator?.wait();

        await loginButtonLocator?.click();

        // login
        const usernameLocator = this.page?.locator('input[name="L#AUSW"]');
        const pwLocator = this.page?.locator('input[name="LPASSW"]');
        const loginBtnLocator = this.page?.locator('input[name="LLOGIN"]');

        await Promise.all([
            usernameLocator?.wait(),
            pwLocator?.wait(),
            loginBtnLocator?.wait(),
        ]);

        await usernameLocator?.fill(this.username);
        await pwLocator?.fill(this.pw);
        await loginBtnLocator?.click();

        // check if login is successful, maybe through cookie?
        await this.page?.waitForNetworkIdle({
            idleTime: 2000,
        });

        if (!await this.isLoggedIn())
            throw new Error("Could not log in. Cookie is not set.");
    }

    protected async isLoggedIn(): Promise<boolean> {
        if (!this.isActive()) {
            throw new Error("Could check if logged in. Browser inactive!");
        }
        const cookies = await this.context?.cookies();
        if (!Array.isArray(cookies) || cookies.length === 0)
            return false;

        for (const cookie of cookies) {
            if (cookie.domain.includes(this.host) && cookie.path.includes("oidcp")) {
                return true;
            }
        }

        return false;
    }

    async logout() {
        if (!this.isActive()) {
            throw new Error("Could not log out. Browser inactive!");
        }

        if (await this.isLoggedIn()) {
            const logoutLocator = this.page?.locator('input[name="Z1LP_AUTHFU_1"]')
            try {
                await logoutLocator?.wait();
                await logoutLocator?.click();

                await this.page?.waitForNetworkIdle({
                    idleTime: 2000,
                });
                if (await this.isLoggedIn()) {
                    console.warn("Unable to logout. Cookie is still set.")
                }
            } catch (e){
                // ignore
            }
        }

        await this.page?.close();
        await this.context?.close();

        this.page = null;
        this.context = null;
    }

    async listBorrows(): Promise<Borrow[]> {
        await this.goToBorrow();

        const borrows: Borrow[] = [];

        const table = await this.page?.$("table#resptable-1");
        if (!table) {
            throw new Error("Could not find borrows. Table not found!");
        }

        const headers = await table.$$("thead th");
        const columnIds = {
            mark: 0,
            timeToReturn: 1,
            library: 2,
            title: 3,
            hint: 4,
        }
        for (const [i, header] of headers.entries()) {
            const innerText = (await header.evaluate(el => el.innerText)).toLowerCase();
            if (innerText.includes("mark")) {
                columnIds.mark = i;
            } else if (innerText.includes("fällig")) {
                columnIds.timeToReturn = i;
            } else if (innerText.includes("bibliothek")) {
                columnIds.library = i;
            } else if (innerText.includes("titel")) {
                columnIds.title = i;
            } else if (innerText.includes("hinweis")) {
                columnIds.hint = i;
            }
        }

        // mark all rows and check if renewable
        const submitWidget_Check = await this.page?.$('.widget-submit [data-fld="$$GFBO_7"]');
        if (submitWidget_Check) {
            const checkboxes = await table.$$("tbody .rTable_td_check label");
            for (const checkbox of checkboxes) {
                await checkbox.evaluate((el) => {
                    el.click();
                });
            }
            await submitWidget_Check.click();
            await this.page?.waitForNetworkIdle({
                idleTime: 2000,
            });
        }

        const rows = await this.page?.$$("table#resptable-1 tbody tr");
        if (!rows)
            throw new Error("Could not find rows.");
        for (const row of rows) {
            const data = await row.$$("td");
            if (data.length < 5)
                continue;

            const borrow: Borrow = {
                timeToReturn: new Date(),
                title: "",
                library: "",
                author: "",
                category: "",
                id: "",

                rawHint: "",
                renewable: Renewable.UNKNOWN,
                renewals: -1,
            };

            // timeToReturn
            const timeToReturnStr = await data[columnIds.timeToReturn].evaluate(el => el.innerText);
            const dateParts = timeToReturnStr.trim().split(".");
            if (dateParts.length === 3) {
                borrow.timeToReturn = new Date(parseInt(dateParts[2]), parseInt(dateParts[1])-1, parseInt(dateParts[0]), 1, 1);
            }

            // library
            borrow.library = (await data[columnIds.library].evaluate(el => el.innerText)).trim();

            // title, author, id, category
            const titleCol = (await data[columnIds.title].evaluate(el => el.innerText)).trim();
            const titleSplit = titleCol.split("/");
            const rest = titleSplit.pop();

            borrow.title = titleSplit.join(" ").trim();

            if (rest) {
                const restParts = rest.split("\n");
                if (restParts.length === 3) {
                    borrow.author = restParts[0].trim();
                    borrow.category = restParts[1].trim();
                    borrow.id = restParts[2].trim();
                }
            }

            // hint and renewals
            let hintCol = (await data[columnIds.hint].evaluate(el => el.innerText)).trim();
            borrow.rawHint = hintCol;
            hintCol = hintCol.toLowerCase();
            if (hintCol.includes("noch nicht möglich")) {
                borrow.renewable = Renewable.NOT_YET;
            } else if (hintCol.includes("nicht verlängerbar")) {
                borrow.renewable = Renewable.NO;
            } else if (hintCol.includes("verlängerbar")) {
                borrow.renewable = Renewable.YES;
            }
            borrow.renewals = parseInt(hintCol.split("\n").pop() ?? "0");
            if (isNaN(borrow.renewals))
                borrow.renewals = 0;

            borrows.push(borrow);
        }

        return borrows;
    }

    protected async goToBorrow(): Promise<void> {
        if (!this.isActive()) {
            throw new Error("Could not go to borrows. Browser inactive!");
        }
        if (!await this.isLoggedIn()) {
            await this.login();
            if (!await this.isLoggedIn()) {
                throw new Error("Could not go to borrows. Could not login");
            }
        }

        const myBorrowsSeletor = '#konto-services a[href*="sp=S*SZA"]';

        if (!await this.page?.$(myBorrowsSeletor)) {
            await this.goToMyAccount();
        }

        await this.page?.locator(myBorrowsSeletor).click();
        await this.page?.locator("#resptable-1").wait();
    }

    protected async goToMyAccount(): Promise<void> {
        if (!this.isActive()) {
            throw new Error("Could not go to borrows. Browser inactive!");
        }
        if (!await this.isLoggedIn()) {
            await this.login();
            if (!await this.isLoggedIn()) {
                throw new Error("Could not go to borrows. Could not login");
            }
        }

        const myAccountLocator = this.page?.locator('.nav-konto a');
        await myAccountLocator?.wait();
        await myAccountLocator?.click();

        await this.page?.locator("#konto-services").wait();
    }
}