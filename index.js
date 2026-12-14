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

// Junk prefix cleaner
function cleanRealmName(name) {
  let clean = (name || '').trim();
  const junkPrefixes = [
    'Search ', 'All ', 'View ', 'Category ', 'Region ', 'Game Version ',
    'World of Warcraft ', 'Americas & Oceania ', 'Europe ', 'Korea ', 'Taiwan ',
    'Gold ', 'Token ', 'Status ', 'Classic ', 'Hardcore ', 'Season of Discovery '
  ];
  for (const prefix of junkPrefixes) {
    if (clean.startsWith(prefix)) {
      clean = clean.slice(prefix.length).trim();
    }
  }
  // Agar bahut lamba sentence hai toh aakhri 2 words lo
  const parts = clean.split(' ');
  if (parts.length > 3) {
    clean = parts.slice(-2).join(' ');
  }
  return clean;
}

// Universal Regex Parser (Retail + Classic)
function parseTextToServers(rawText) {
  const servers = [];
  // Sab newlines ko space banao
  const cleanText = rawText.replace(/\r?\n|\r/g, ' ').replace(/\s+/g, ' ').trim();

  // 1. Strict Regex (Retail style: Name + Type + Pop + TZ + Category)
  const strictRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(Normal|Roleplaying)\s+(New Players|Low|Medium|High|Full|Locked)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\s+(United States|Brazil|Oceanic|Latin America|German|English|French|Spanish|Russian|Italian|Korea|Taiwan|Global)/g;

  let match;
  while ((match = strictRegex.exec(cleanText)) !== null) {
    const realmName = cleanRealmName(match[1]);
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

  // 2. Agar 0 mile toh Flexible Regex (Classic style: Name + TZ + Category, Type/Pop optional)
  if (servers.length === 0) {
    const flexibleRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\s+(United States|Brazil|Oceanic|Latin America|German|English|French|Spanish|Russian|Italian|Korea|Taiwan|Global)/g;
    while ((match = flexibleRegex.exec(cleanText)) !== null) {
      const realmName = cleanRealmName(match[1]);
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

  // 3. Agar ab bhi 0 mile (Classic me kabhi sirf RealmName + Normal + TZ hota hai bina Country ke)
  if (servers.length === 0) {
    const ultraFlexRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(Normal|Roleplaying)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})/g;
    while ((match = ultraFlexRegex.exec(cleanText)) !== null) {
      const realmName = cleanRealmName(match[1]);
      if (realmName.length > 1) {
        servers.push({
          status: 'Up',
          realmName,
          type: match[2],
          population: 'Unknown',
          timezone: match[3],
          category: 'Unknown'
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
      // User-Agent set karo taaki Blizzard block na kare
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      
      try {
        await page.goto(item.url, { 
          waitUntil: 'networkidle2', 
          timeout: 60000 
        });

        // Classic pages ke liye 10 second wait
        await new Promise(r => setTimeout(r, 10000));

        // DOM Extraction (Universal: table, role=row, ya div grid)
        let domServers = await page.evaluate(() => {
          const servers = [];
          
          // Strategy A: Direct table rows
          const tableRows = document.querySelectorAll('table tbody tr, [role="row"]');
          tableRows.forEach(row => {
            const cells = row.querySelectorAll('td, [role="cell"]');
            if (cells.length >= 4) {
              const texts = Array.from(cells).map(c => (c.innerText || '').trim());
              const typeIdx = texts.findIndex(t => /^(Normal|Roleplaying)$/.test(t));
              const popIdx = texts.findIndex(t => /^(New Players|Low|Medium|High|Full|Locked)$/.test(t));
              const tzIdx = texts.findIndex(t => /^(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})$/.test(t));
              
              if (typeIdx !== -1 || tzIdx !== -1) {
                let realmName = '';
                for (let i = 0; i < (typeIdx !== -1 ? typeIdx : tzIdx); i++) {
                  if (texts[i] && texts[i].length > 1 && texts[i] !== 'View') {
                    realmName = texts[i];
                    break;
                  }
                }
                if (realmName) {
                  const hasDown = row.querySelector('[class*="down"], [class*="red"]');
                  servers.push({
                    status: hasDown ? 'Down' : 'Up',
                    realmName,
                    type: typeIdx !== -1 ? texts[typeIdx] : 'Normal',
                    population: popIdx !== -1 ? texts[popIdx] : 'Unknown',
                    timezone: tzIdx !== -1 ? texts[tzIdx] : '',
                    category: tzIdx !== -1 ? (texts[tzIdx + 1] || '') : ''
                  });
                }
              }
            }
          });

          // Strategy B: Div-based rows (agar table nahi mila)
          if (servers.length === 0) {
            const allDivs = document.querySelectorAll('div');
            for (const div of allDivs) {
              const text = div.innerText || '';
              if (text.length < 15 || text.length > 250) continue;

              // Check karo ki isme timezone ya type hai
              const hasType = /\b(Normal|Roleplaying)\b/.test(text);
              const hasTz = /\b(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\b/.test(text);
              
              if (hasType || hasTz) {
                const children = Array.from(div.children);
                if (children.length >= 3 && children.length <= 10) {
                  const childTexts = children.map(c => (c.innerText || '').trim());
                  const typeIdx = childTexts.findIndex(t => /^(Normal|Roleplaying)$/.test(t));
                  const popIdx = childTexts.findIndex(t => /^(New Players|Low|Medium|High|Full|Locked)$/.test(t));
                  const tzIdx = childTexts.findIndex(t => /^(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})$/.test(t));

                  if (typeIdx !== -1 || tzIdx !== -1) {
                    let realmName = '';
                    const limit = typeIdx !== -1 ? typeIdx : tzIdx;
                    for (let i = 0; i < limit; i++) {
                      if (childTexts[i] && childTexts[i].length > 1 && childTexts[i] !== 'View') {
                        realmName = childTexts[i];
                        break;
                      }
                    }
                    if (realmName) {
                      const hasDown = div.querySelector('[class*="down"], [class*="red"]');
                      servers.push({
                        status: hasDown ? 'Down' : 'Up',
                        realmName,
                        type: typeIdx !== -1 ? childTexts[typeIdx] : 'Normal',
                        population: popIdx !== -1 ? childTexts[popIdx] : 'Unknown',
                        timezone: tzIdx !== -1 ? childTexts[tzIdx] : '',
                        category: tzIdx !== -1 ? (childTexts[tzIdx + 1] || '') : ''
                      });
                    }
                  }
                }
              }
            }
          }

          // Deduplicate
          const unique = [];
          const seen = new Set();
          for (const s of servers) {
            const key = s.realmName.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              unique.push(s);
            }
          }
          return unique;
        });

        let finalServers = domServers;

        // Agar DOM se kam aaye toh Text Parser
        if (finalServers.length < 5) {
          console.log(`⚠️ DOM se sirf ${finalServers.length} servers mile, Text Parser use kar raha hu...`);
          const rawText = await page.evaluate(() => document.body.innerText);
          
          // Debug ke liye pehle 500 characters print karo agar 0 mile
          if (finalServers.length === 0) {
            console.log("🔍 Debug RawText Preview (first 500 chars):", rawText.slice(0, 500));
          }
          
          finalServers = parseTextToServers(rawText);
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
