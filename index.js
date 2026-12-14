const puppeteer = require('puppeteer-core');
const axios = require('axios');

const FIREBASE_URL = process.env.FIREBASE_URL;

const gameData = [
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'americas', regionName: 'Americas & Oceania', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/us/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'europe', regionName: 'Europe', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/eu/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'korea', regionName: 'Korea', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/kr/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'taiwan', regionName: 'Taiwan', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/tw/server-status' }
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

    for (const item of gameData) {
      console.log(`\n--- Scrape kar raha hu: ${item.versionName} -> ${item.regionName} ---`);
      const page = await browser.newPage();
      
      try {
        await page.goto(item.url, { waitUntil: 'networkidle2', timeout: 60000 });
        await new Promise(r => setTimeout(r, 8000));

        // FIXED DOM Extraction
        let domServers = await page.evaluate(() => {
          const servers = [];
          const allElements = document.querySelectorAll('div, tr, li');
          
          for (const el of allElements) {
            const text = el.innerText || '';
            if (text.length < 20 || text.length > 250) continue;
            
            if (/\b(Normal|Roleplaying)\b/.test(text) && /\b(New Players|Low|Medium|High|Full|Locked)\b/.test(text)) {
              const children = Array.from(el.children);
              if (children.length >= 4 && children.length <= 10) {
                const childTexts = children.map(c => (c.innerText || '').trim());
                const typeIdx = childTexts.findIndex(t => /^(Normal|Roleplaying)$/.test(t));
                const popIdx = childTexts.findIndex(t => /^(New Players|Low|Medium|High|Full|Locked)$/.test(t));
                
                let realmName = '';
                for (let i = 0; i < typeIdx; i++) {
                  if (childTexts[i] && childTexts[i].length > 1 && childTexts[i] !== 'View') {
                    realmName = childTexts[i];
                    break;
                  }
                }
                
                // FIX STATUS: Check all icons
                let status = 'Up';
                // Check for Lock icon (Population Locked ya svg lock)
                if (childTexts[popIdx] === 'Locked' || el.innerHTML.includes('lock') || el.innerHTML.includes('Lock')) {
                  status = 'Locked';
                } 
                // Check for Down icon (red cross, class down)
                else if (el.querySelector('[class*="down"], [class*="red"], .icon-down') || el.innerHTML.includes('icon-down')) {
                  status = 'Down';
                }

                // FIX TIMEZONE & CATEGORY: Use full row text with regex
                let timezone = '';
                let category = '';
                
                // Match timezone anywhere in the row text
                const tzMatch = text.match(/\b(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\b/);
                if (tzMatch) {
                  timezone = tzMatch[1];
                  
                  // Extract text after timezone
                  const afterTz = text.slice(text.indexOf(tzMatch[0]) + tzMatch[0].length).trim();
                  
                  // Match known categories from the list
                  const catMatch = afterTz.match(/^(United States|Brazil|Oceanic|Latin America|German|English|French|Spanish|Russian|Italian|Korea|Taiwan|Global)/);
                  if (catMatch) {
                    category = catMatch[1];
                  } else {
                    // Fallback: first 1-2 words
                    const fallback = afterTz.match(/^([A-Za-z]+(?:\s[A-Za-z]+)?)/);
                    if (fallback) category = fallback[1].trim();
                  }
                }

                if (realmName && typeIdx !== -1 && popIdx !== -1) {
                  servers.push({
                    status,
                    realmName,
                    type: childTexts[typeIdx],
                    population: childTexts[popIdx],
                    timezone,
                    category
                  });
                }
              }
            }
          }
          
          // Deduplicate
          const unique = [];
          const seen = new Set();
          for (const s of servers) {
            if (!seen.has(s.realmName)) {
              seen.add(s.realmName);
              unique.push(s);
            }
          }
          return unique;
        });

        let finalServers = domServers;

        // Fallback text parser
        if (finalServers.length < 10) {
          console.log(`⚠️ DOM se sirf ${finalServers.length} servers mile, Text Parser use kar raha hu...`);
          const rawText = await page.evaluate(() => document.body.innerText);
          
          const cleanText = rawText.replace(/\r?\n|\r/g, ' ').replace(/\s+/g, ' ').trim();
          const strictRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(Normal|Roleplaying)\s+(New Players|Low|Medium|High|Full|Locked)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\s+(United States|Brazil|Oceanic|Latin America|German|English|French|Spanish|Russian|Italian|Korea|Taiwan|Global)/g;
          
          let match;
          while ((match = strictRegex.exec(cleanText)) !== null) {
            let realmName = match[1].trim();
            const junkPrefixes = ['Search ', 'All ', 'View ', 'Category ', 'Region ', 'Game Version ', 'World of Warcraft ', 'Americas & Oceania ', 'Europe ', 'Korea ', 'Taiwan ', 'Gold ', 'Token ', 'Status '];
            for (const prefix of junkPrefixes) {
              if (realmName.startsWith(prefix)) realmName = realmName.slice(prefix.length).trim();
            }
            const parts = realmName.split(' ');
            if (parts.length > 3) realmName = parts.slice(-2).join(' ');
            
            if (realmName.length > 1) {
              finalServers.push({
                status: match[3] === 'Locked' ? 'Locked' : 'Up', // Locked status infer from population
                realmName,
                type: match[2],
                population: match[3],
                timezone: match[4],
                category: match[5]
              });
            }
          }
          
          const uniqueMap = new Map();
          for (const s of finalServers) uniqueMap.set(s.realmName, s);
          finalServers = Array.from(uniqueMap.values());
        }

        const finalData = {
          gameVersion: item.versionName,
          regionName: item.regionName,
          lastUpdated: Date.now(),
          totalServers: finalServers.length,
          servers: finalServers
        };

        if (finalServers.length === 0) {
          finalData.rawText = await page.evaluate(() => document.body.innerText);
          console.log("❌ 0 servers mile! rawText save kar raha hu debugging ke liye.");
        } else {
          console.log(`✅ Structured data ready! ${finalServers.length} servers mile.`);
        }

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
