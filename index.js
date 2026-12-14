const puppeteer = require('puppeteer-core');
const axios = require('axios');

const FIREBASE_URL = process.env.FIREBASE_URL;

async function scrapeWoWStatus() {
  console.log("1. Headless browser start kar raha hu...");
  
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: "new",
      executablePath: '/usr/bin/google-chrome-stable', 
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });
    
    const page = await browser.newPage();
    
    console.log("2. WoW Server Status page open kar raha hu...");
    await page.goto('https://worldofwarcraft.blizzard.com/en-us/worldsoul/us/server-status', { 
      waitUntil: 'networkidle2', 
      timeout: 60000 
    });

    console.log("3. Server list load hone ka wait kar raha hu...");
    await new Promise(r => setTimeout(r, 6000)); 

    console.log("4. Page se text nikaal raha hu...");
    const pageText = await page.evaluate(() => {
        return document.body.innerText;
    });

    console.log("5. Text mil gaya! Firebase me save kar raha hu...");

    await axios.put(`${FIREBASE_URL}/wow_status.json`, {
      lastUpdated: Date.now(),
      rawText: pageText
    }, { timeout: 15000 });
    
    console.log("✅ Data successfully Firebase me save ho gaya!");

  } catch (error) {
    console.error("❌ Error aaya bhai:", error.message);
    if (browser) await browser.close();
    process.exit(1);
  } finally {
    if (browser) await browser.close();
  }
}

scrapeWoWStatus();