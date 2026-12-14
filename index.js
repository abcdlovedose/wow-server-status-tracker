const puppeteer = require('puppeteer-core');
const axios = require('axios');

const FIREBASE_URL = process.env.FIREBASE_URL;

// 4 Regions ka data
const regions = [
  { key: 'americas', name: 'Americas & Oceania', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/us/server-status' },
  { key: 'europe', name: 'Europe', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/eu/server-status' },
  { key: 'korea', name: 'Korea', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/kr/server-status' },
  { key: 'taiwan', name: 'Taiwan', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/tw/server-status' }
];

async function scrapeAllRegions() {
  console.log("1. Headless browser start kar raha hu...");
  
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: "new",
      executablePath: '/usr/bin/google-chrome-stable',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    for (const region of regions) {
      console.log(`\n--- ${region.name} scrape kar raha hu ---`);
      
      const page = await browser.newPage();
      
      try {
        await page.goto(region.url, { 
          waitUntil: 'networkidle2', 
          timeout: 60000 
        });

        // Page load hone ka wait
        await new Promise(r => setTimeout(r, 6000));

        const pageText = await page.evaluate(() => {
          return document.body.innerText;
        });

        console.log(`✅ ${region.name} ka text mil gaya! Firebase me save kar raha hu...`);

        // Firebase me region-wise save kar raha hu
        await axios.put(`${FIREBASE_URL}/wow_status/${region.key}.json`, {
          regionName: region.name,
          lastUpdated: Date.now(),
          rawText: pageText
        }, { timeout: 15000 });

        console.log(`✅ ${region.name} ka data save ho gaya!`);

      } catch (innerError) {
        console.error(`❌ ${region.name} me error aaya:`, innerError.message);
        // Ek region fail hone par bhi baaki regions chalte rahein
      } finally {
        await page.close();
      }
    }

    console.log("\n🎉 Saare regions ka data Firebase me save ho gaya!");

  } catch (error) {
    console.error("❌ Main Error aaya bhai:", error.message);
    process.exit(1);
  } finally {
    if (browser) await browser.close();
  }
}

scrapeAllRegions();
