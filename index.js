const puppeteer = require('puppeteer-core');
const axios = require('axios');

const FIREBASE_URL = process.env.FIREBASE_URL;

// Dono Game Versions aur unke 4 Regions ka data
const gameData = [
  // --- RETAIL / MODERN WOW ---
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'americas', regionName: 'Americas & Oceania', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/us/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'europe', regionName: 'Europe', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/eu/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'korea', regionName: 'Korea', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/kr/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'taiwan', regionName: 'Taiwan', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/tw/server-status' },

  // --- WOW CLASSIC ---
  { version: 'classic', versionName: 'WoW Classic', region: 'americas', regionName: 'Americas & Oceania', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/us/server-status' },
  { version: 'classic', versionName: 'WoW Classic', region: 'europe', regionName: 'Europe', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/eu/server-status' },
  { version: 'classic', versionName: 'WoW Classic', region: 'korea', regionName: 'Korea', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/kr/server-status' },
  { version: 'classic', versionName: 'WoW Classic', region: 'taiwan', regionName: 'Taiwan', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/tw/server-status' }
];

async function scrapeAllData() {
  console.log("1. Headless browser start kar raha hu...");
  
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: "new",
      executablePath: '/usr/bin/google-chrome-stable',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    // Har ek URL ke liye loop chalayenge
    for (const item of gameData) {
      console.log(`\n--- Scrape kar raha hu: ${item.versionName} -> ${item.regionName} ---`);
      
      const page = await browser.newPage();
      
      try {
        await page.goto(item.url, { 
          waitUntil: 'networkidle2', 
          timeout: 60000 
        });

        // Page load hone ka wait (6 seconds)
        await new Promise(r => setTimeout(r, 6000));

        const pageText = await page.evaluate(() => {
          return document.body.innerText;
        });

        console.log(`✅ Text mil gaya! Firebase me save kar raha hu...`);

        // Firebase me path: wow_status/retail/americas.json
        // Agar aap chahte ho ki path me versionName (jaise "Retail / Modern WoW") aaye, toh neeche wali line me `${item.version}` ki jagah `${item.versionName}` kar do, par URL me space/problem aayegi isliye hum short key use kar rahe hain.
        const firebasePath = `wow_status/${item.version}/${item.region}.json`;

        await axios.put(`${FIREBASE_URL}/${firebasePath}`, {
          gameVersion: item.versionName,
          regionName: item.regionName,
          lastUpdated: Date.now(),
          rawText: pageText
        }, { timeout: 15000 });

        console.log(`✅ Data successfully save ho gaya: ${firebasePath}`);

      } catch (innerError) {
        console.error(`❌ Error aaya (${item.versionName} - ${item.regionName}):`, innerError.message);
        // Ek region fail hone par baaki regions chalte rahein
      } finally {
        await page.close();
      }
    }

    console.log("\n🎉 Saare Game Versions aur Regions ka data Firebase me save ho gaya!");

  } catch (error) {
    console.error("❌ Main Error aaya bhai:", error.message);
    process.exit(1);
  } finally {
    if (browser) await browser.close();
  }
}

scrapeAllData();
