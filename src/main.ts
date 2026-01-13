import {VoebbAPI} from "./voebb";
import puppeteer from "puppeteer"
import {loadEnvFile} from "node:process";


await (async () => {
    loadEnvFile("./.env.cynthi");

    const ENV = {
        username: process.env.VOEBB_USERNAME,
        password: process.env.VOEBB_PASSWORD,
    }

    const browser = await puppeteer.launch({
        headless: false,
    });

    const voebb = new VoebbAPI(browser, ENV.username, ENV.password);
    await voebb.init();
    await voebb.login();
    console.log(await voebb.listBorrows());

    setTimeout(async () => {
        await voebb.logout();
        await browser.close();
    }, 5000);
})();


