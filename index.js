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

// Universal Parser: Retail aur Classic dono ke liye
function parseTextToServers(rawText, versionType) {
  const servers = [];
  const cleanText = rawText.replace(/\r?\n|\r/g, ' ').replace(/\s+/g, ' ').trim();

  // Pehle try karo strict pattern (Retail ke liye):
  const strictRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(Normal|Roleplaying)\s+(New Players|Low|Medium|High|Full|Locked)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\s+(United States|Brazil|Oceanic|Latin America|German|English|French|Spanish|Russian|Italian|Korea|Taiwan|Global)/g;

  let match;
  while ((match = strictRegex.exec(cleanText)) !== null) {
    let realmName = cleanRealmName(match[1]);
    if (realmName.length > 1) {
      servers.push({
        status: 'Up',
        realmName,
        type: match[2],
        population: match[3],
        timezone: match[4],
        category: match[5]
      });
    }
  }

  // Agar strict se kuch nahi mila (ya Classic hai), toh flexible pattern use karo
  if (servers.length === 0) {
    // Flexible: RealmName + Timezone + Category (Type/Population optional)
    // Ye pattern Classic pages ke liye hai jahan columns alag hain
    const flexibleRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\s+(United States|Brazil|Oceanic|Latin America|German|English|French|Spanish|Russian|Italian|Korea|Taiwan|Global)/g;

    while ((match = flexibleRegex.exec(cleanText)) !== null) {
      let realmName = cleanRealmName(match[1]);
      // Type/Population default set karo
      if (realmName.length > 1) {
        servers.push({
          status: 'Up',
          realmName,
          type: 'Normal',
          population: 'Unknown',
          timezone: match[2],
          category: match[3]
        });
      }
    }
  }

  // Deduplicate
  const uniqueMap = new Map();
  for (const s of servers) {
    uniqueMap.set(s.realmName, s);
  }
  return Array.from(uniqueMap.values());
}

// Helper: Junk prefixes hatao
function cleanRealmName(name) {
  let clean = name.trim();
  const junkPrefixes = [
    'Search ', 'All ', 'View ', 'Category ', 'Region ', 'Game Version ',
    'World of Warcraft ', 'Americas & Oceania ', 'Europe ', 'Korea ', 'Taiwan ',
    'Gold ', 'Token ', 'Status ', 'Classic ', 'Hardcore '
  ];
  for (const prefix of junkPrefixes) {
    if (clean.startsWith(prefix)) {
      clean = clean.slice(prefix.length).trim();
    }
  }
  const parts = clean.split(' ');
  if (parts.length > 3) {
    clean = parts.slice(-2).join(' ');
  }
  return clean;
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

        await new Promise(r => setTimeout(r, 8000));

        // DOM extraction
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
                const tzIdx = childTexts.findIndex(t => /^(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})$/.test(t));
                
                let realmName = '';
                for (let i = 0; i < typeIdx; i++) {
                  if (childTexts[i] && childTexts[i].length > 1 && childTexts[i] !== 'View') {
                    realmName = childTexts[i];
                    break;
                  }
                }
                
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

        // Agar DOM se kam aaye toh text parser use karo
        if (finalServers.length < 10) {
          console.log(`⚠️ DOM se sirf ${finalServers.length} servers mile, Text Parser use kar raha hu...`);
          const rawText = await page.evaluate(() => document.body.innerText);
          finalServers = parseTextToServers(rawText, item.version);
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
