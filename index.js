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
  { version: 'classic', versionName: 'WoW Classic', region: 'Taiwan', regionName: 'Taiwan', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/tw/server-status' }
];

// Helper function: Text ko parse karke structured JSON banata hai
function parseTextToServers(rawText) {
  const lines = rawText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  
  // Header lines jo ignore karni hain
  const ignorePhrases = [
    'Server Status', 'This page lists', 'Game Version', 'World of Warcraft', 'Region',
    'Category', 'Search', 'Follow Warcraft', 'Privacy Preference', 'Your Privacy',
    'Required Cookies', 'Performance Cookies', 'Functional Cookies', 'Social Media',
    'Blizzard & Affiliate', 'More information', 'Cookie List', 'Leg.Interest', 'label',
    'Americas & Oceania', 'Europe', 'Korea', 'Taiwan', 'All', 'Normal', 'Roleplaying',
    'Locked', 'New Players', 'Low', 'Medium', 'High', 'Full'
  ];
  
  // Status ke liye common words
  const statusWords = ['Normal', 'Roleplaying', 'Locked'];
  // Population ke liye common words
  const popWords = ['New Players', 'Low', 'Medium', 'High', 'Full', 'Locked'];
  // Timezone patterns
  const tzPatterns = /^(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})$/;
  
  const servers = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Check karo ki ye ek server name lagta hai
    // Server name aksar kisi bhi phrase se match nahi karta aur uske baad status/pop/timezone aata hai
    const nextLine1 = lines[i + 1] || '';
    const nextLine2 = lines[i + 2] || '';
    const nextLine3 = lines[i + 3] || '';
    const nextLine4 = lines[i + 4] || '';

    // Agar agle 5 lines me timezone pattern dikhe, toh ye ek server block hai
    const block = [line, nextLine1, nextLine2, nextLine3, nextLine4];
    const hasTz = block.some(l => tzPatterns.test(l));

    if (hasTz) {
      // Block me se timezone aur uske aage ka category nikaalo
      const tzIndex = block.findIndex(l => tzPatterns.test(l));
      
      let realmName = block[0];
      let type = block[1];
      let population = block[2];
      let timezone = block[tzIndex];
      let category = block[tzIndex + 1] || '';

      // Agar type status word nahi hai (jaise "Roleplaying" hai), toh population alag hoga
      if (!statusWords.includes(type) && !statusWords.includes(population)) {
        // Handle unusual order
      }

      // Check karo ki realmName valid hai (ignorePhrases se match nahi karta)
      const isValidRealm = !ignorePhrases.some(phrase => realmName.startsWith(phrase)) && 
                           !/^\d+/.test(realmName) && 
                           realmName.length > 1;

      if (isValidRealm) {
        servers.push({
          realmName: realmName,
          type: type,
          population: population,
          timezone: timezone,
          category: category,
          status: 'Up' // Default, kyunki green tick innerText me nahi aata
        });
        i += 5; // Agle server par jao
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

        // Pehle DOM se structured nikaalne ki koshish
        const domData = await page.evaluate(() => {
          const servers = [];
          const rows = document.querySelectorAll('table tbody tr, [role="row"]');
          
          rows.forEach(row => {
            const cells = row.querySelectorAll('td, [role="cell"]');
            if (cells.length >= 5) {
              const statusCell = cells[0];
              const hasGreenTick = statusCell.querySelector('svg, img, [class*="up"], [class*="green"]');
              
              let statusText = statusCell.innerText.trim();
              if (!statusText && hasGreenTick) statusText = 'Up';

              const serverData = {
                status: statusText || 'Up',
                realmName: cells[1]?.innerText.trim() || '',
                type: cells[2]?.innerText.trim() || '',
                population: cells[3]?.innerText.trim() || '',
                timezone: cells[4]?.innerText.trim() || '',
                category: cells[5]?.innerText.trim() || ''
              };

              if (serverData.realmName && serverData.realmName.length > 1) {
                servers.push(serverData);
              }
            }
          });

          return servers;
        });

        let finalServers = domData;

        // Agar DOM se nahi mila, toh text parser use karo
        if (finalServers.length === 0) {
          console.log("⚠️ DOM se nahi mila, text parser use kar raha hu...");
          const rawText = await page.evaluate(() => document.body.innerText);
          finalServers = parseTextToServers(rawText);
        }

        // Final data object
        const finalData = {
          gameVersion: item.versionName,
          regionName: item.regionName,
          lastUpdated: Date.now(),
          totalServers: finalServers.length,
          servers: finalServers
        };

        console.log(`✅ Structured data ready! ${finalServers.length} servers mile`);

        const firebasePath = `wow_status/${item.version}/${item.region}.json`;

        await axios.put(`${FIREBASE_URL}/${firebasePath}`, finalData, { timeout: 15000 });

        console.log(`✅ Data successfully save ho gaya: ${firebasePath}`);

      } catch (innerError) {
        console.error(`❌ Error aaya (${item.versionName} - ${item.regionName}):`, innerError.message);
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
