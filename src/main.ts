import {VoebbAPI} from "./voebb.js";
import puppeteer from "puppeteer"
import {loadEnvFile} from "node:process";


await (async () => {
    loadEnvFile("./.env.cynthi");

    const ENV = {
        username: process.env.VOEBB_USERNAME ?? "",
        password: process.env.VOEBB_PASSWORD ?? "",
    }

    const browser = await puppeteer.launch({
        headless: true,
    });

    if (!ENV.username.length || !ENV.password.length) {
        throw new Error("No username and/or password provided");
    }

    const voebb = new VoebbAPI(browser, ENV.username, ENV.password);
    await voebb.init();
    await voebb.login();
    const borrows = await voebb.listBorrows();
    console.log(borrows);

    setTimeout(async () => {
        await voebb.logout();
        await browser.close();
    }, 5000);
})();


