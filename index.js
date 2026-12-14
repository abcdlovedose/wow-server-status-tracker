const puppeteer = require('puppeteer-core');
const axios = require('axios');

const FIREBASE_URL = process.env.FIREBASE_URL;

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

// Improved Text Parser: 5-6 line blocks ko structured JSON me badalta hai
function parseTextToServers(rawText) {
  const lines = rawText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  
  const statusWords = ['Normal', 'Roleplaying'];
  const popWords = ['New Players', 'Low', 'Medium', 'High', 'Full', 'Locked'];
  const tzPatterns = /^(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})$/;
  
  const servers = [];
  let i = 0;

  while (i < lines.length) {
    const block = lines.slice(i, i + 6);
    const tzIndex = block.findIndex(l => tzPatterns.test(l));

    if (tzIndex !== -1) {
      const realmName = block[0];
      const type = block[1];
      const population = block[2];
      const timezone = block[tzIndex];
      const category = block[tzIndex + 1] || '';

      // Valid server check: realmName ignore list se bahar ho
      const ignore = ['Server Status', 'GAME VERSION', 'REGION', 'CATEGORY', 'SEARCH', 'Follow Warcraft'];
      const isValid = !ignore.some(p => realmName.includes(p)) && realmName.length > 1;

      if (isValid && statusWords.includes(type)) {
        servers.push({
          status: 'Up', // innerText me icon nahi aata, default Up
          realmName,
          type,
          population,
          timezone,
          category
        });
        i += 5;
        continue;
      }
    }
    i++;
  }
  return servers;
}

async function scrapeAllData() {
  console.log("1. Headless browser start kar raha hu...");
  
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: "new",
      executablePath: '/usr/bin/google-chrome-stable',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    for (const item of gameData) {
      console.log(`\n--- Scrape kar raha hu: ${item.versionName} -> ${item.regionName} ---`);
      
      const page = await browser.newPage();
      
      try {
        await page.goto(item.url, { 
          waitUntil: 'networkidle2', 
          timeout: 60000 
        });

        await new Promise(r => setTimeout(r, 6000));

        // Pehle DOM se structured nikaalo (table ya role="row")
        let servers = await page.evaluate(() => {
          const rows = document.querySelectorAll('table tbody tr, [role="row"], .server-list-row');
          const result = [];
          
          rows.forEach(row => {
            const cells = row.querySelectorAll('td, [role="cell"], div');
            if (cells.length >= 4) {
              const statusCell = cells[0];
              const hasGreenTick = statusCell.querySelector('svg, img, [class*="up"], [class*="green"]');
              
              const data = {
                status: statusCell.innerText.trim() || (hasGreenTick ? 'Up' : 'Unknown'),
                realmName: cells[1]?.innerText.trim() || '',
                type: cells[2]?.innerText.trim() || '',
                population: cells[3]?.innerText.trim() || '',
                timezone: cells[4]?.innerText.trim() || '',
                category: cells[5]?.innerText.trim() || ''
              };
              if (data.realmName.length > 1 && !data.realmName.includes('Status')) {
                result.push(data);
              }
            }
          });
          return result;
        });

        // Agar DOM fail, toh text parser use karo
        if (servers.length === 0) {
          console.log("⚠️ DOM se nahi mila, text parser use kar raha hu...");
          const rawText = await page.evaluate(() => document.body.innerText);
          servers = parseTextToServers(rawText);
        }

        // Agar phir bhi khali, toh raw text hi bhej do (fallback)
        const finalData = {
          gameVersion: item.versionName,
          regionName: item.regionName,
          lastUpdated: Date.now(),
          totalServers: servers.length,
          servers: servers.length > 0 ? servers : [],
          rawText: servers.length === 0 ? await page.evaluate(() => document.body.innerText) : undefined
        };

        console.log(`✅ Structured data ready! ${servers.length} servers mile`);

        const firebasePath = `wow_status/${item.version}/${item.region}.json`;
        await axios.put(`${FIREBASE_URL}/${firebasePath}`, finalData, { timeout: 15000 });
        console.log(`✅ Data save ho gaya: ${firebasePath}`);

      } catch (innerError) {
        console.error(`❌ Error aaya (${item.versionName} - ${item.regionName}):`, innerError.message);
      } finally {
        await page.close();
      }
    }

    console.log("\n🎉 Saare data save ho gaye!");

  } catch (error) {
    console.error("❌ Main Error:", error.message);
    process.exit(1);
  } finally {
    if (browser) await browser.close();
  }
}

scrapeAllData();
