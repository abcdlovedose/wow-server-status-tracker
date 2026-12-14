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

// Exact Regex Parser: RealmName + Type + Population + Timezone + Category
function parseTextToServers(rawText) {
  const servers = [];
  // Sab text ko single line me convert karo taaki newline/space ki dikkat na ho
  const cleanText = rawText.replace(/\r?\n|\r/g, ' ').replace(/\s+/g, ' ').trim();

  // Regex Pattern:
  // 1. RealmName: letters, numbers, spaces, apostrophe, hyphen (min 2 chars)
  // 2. Type: Normal | Roleplaying
  // 3. Population: New Players | Low | Medium | High | Full | Locked
  // 4. Timezone: CST | PST | MST | EST | CET | KST | AEDT | GMT±HH:MM
  // 5. Category: United States | Brazil | Oceanic | Latin America | German | English | French | Spanish | Russian | Italian | Korea | Taiwan | Global
  const regex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(Normal|Roleplaying)\s+(New Players|Low|Medium|High|Full|Locked)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\s+(United States|Brazil|Oceanic|Latin America|German|English|French|Spanish|Russian|Italian|Korea|Taiwan|Global)/g;

  let match;
  while ((match = regex.exec(cleanText)) !== null) {
    let realmName = match[1].trim();
    
    // Prefix cleanup: Agar pichle word se chipka hai (jaise "Search Aegwynn", "View Aerie Peak")
    const junkPrefixes = [
      'Search ', 'All ', 'View ', 'Category ', 'Region ', 'Game Version ',
      'World of Warcraft ', 'Americas & Oceania ', 'Europe ', 'Korea ', 'Taiwan ',
      'Gold ', 'Token ', 'Status '
    ];
    for (const prefix of junkPrefixes) {
      if (realmName.startsWith(prefix)) {
        realmName = realmName.slice(prefix.length).trim();
      }
    }

    // Agar realmName me koi extra sentence aa gaya ho toh aakhri 1-2 words lo
    if (realmName.includes(' ')) {
      // Agar sentence jaisa lambs hai, toh last 2 words lo (realm names 1-3 words ke hote hain)
      const parts = realmName.split(' ');
      if (parts.length > 3) {
        realmName = parts.slice(-2).join(' ');
      }
    }

    if (realmName.length > 1) {
      servers.push({
        status: 'Up', // Icon DOM me hai, text me nahi. Default Up (Down hone par Blizzard icon change karta hai, jo hum DOM se alag handle karenge)
        realmName: realmName,
        type: match[2],
        population: match[3],
        timezone: match[4],
        category: match[5]
      });
    }
  }

  // Deduplicate by realmName
  const uniqueMap = new Map();
  for (const s of servers) {
    uniqueMap.set(s.realmName, s);
  }
  return Array.from(uniqueMap.values());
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

        // Wait for the server list to load
        await new Promise(r => setTimeout(r, 8000)); // 8 sec wait for React render

        // Try to extract from DOM first (most accurate for Status and exact cells)
        let domServers = await page.evaluate(() => {
          const servers = [];
          
          // Find all elements that look like a server row by text pattern
          // A row contains both Type and Population
          const allElements = document.querySelectorAll('div, tr, li');
          
          for (const el of allElements) {
            // Check if this element is a row: it should have direct children or itself contains specific texts
            const text = el.innerText || '';
            if (text.length < 20 || text.length > 250) continue; // row size filter

            // Check for Type & Population presence
            if (/\b(Normal|Roleplaying)\b/.test(text) && /\b(New Players|Low|Medium|High|Full|Locked)\b/.test(text)) {
              // To avoid nested duplicates, check children count and size
              const children = Array.from(el.children);
              if (children.length >= 4 && children.length <= 10) {
                // Extract fields from children innerText
                const childTexts = children.map(c => (c.innerText || '').trim());
                
                // Find indexes of type, population, timezone, category within childTexts
                const typeIdx = childTexts.findIndex(t => /^(Normal|Roleplaying)$/.test(t));
                const popIdx = childTexts.findIndex(t => /^(New Players|Low|Medium|High|Full|Locked)$/.test(t));
                const tzIdx = childTexts.findIndex(t => /^(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})$/.test(t));
                
                // Realm name is usually before type
                let realmName = '';
                for (let i = 0; i < typeIdx; i++) {
                  if (childTexts[i] && childTexts[i].length > 1 && childTexts[i] !== 'View') {
                    realmName = childTexts[i];
                    break; // first valid text before type
                  }
                }
                
                // Status icon detection (svg/img inside first child or before realm)
                const hasDownIcon = el.querySelector('[class*="down"], [class*="red"], .icon-down');
                const status = hasDownIcon ? 'Down' : 'Up';
                
                const category = tzIdx !== -1 ? (childTexts[tzIdx + 1] || '') : '';

                if (realmName && typeIdx !== -1 && popIdx !== -1) {
                  servers.push({
                    status,
                    realmName,
                    type: childTexts[typeIdx],
                    population: childTexts[popIdx],
                    timezone: tzIdx !== -1 ? childTexts[tzIdx] : '',
                    category
                  });
                }
              }
            }
          }
          
          // Deduplicate by realmName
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

        // If DOM fails or returns very few, use regex parser on raw text
        if (finalServers.length < 10) { // threshold, if less than 10, DOM likely failed
          console.log(`⚠️ DOM se sirf ${finalServers.length} servers mile, Regex Text Parser use kar raha hu...`);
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

        if (finalServers.length === 0) {
          finalData.rawText = await page.evaluate(() => document.body.innerText);
          finalData.note = "Structured data nahi mila, rawText debug ke liye save kiya";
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
