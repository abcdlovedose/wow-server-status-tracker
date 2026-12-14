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

function cleanRealmName(name) {
  let clean = (name || '').trim();
  const junkPrefixes = [
    'Search ', 'All ', 'View ', 'Category ', 'Region ', 'Game Version ',
    'World of Warcraft ', 'Americas & Oceania ', 'Europe ', 'Korea ', 'Taiwan ',
    'Gold ', 'Token ', 'Status ', 'Classic ', 'Hardcore ', 'Season of Discovery ',
    'Normal ', 'Roleplaying ', 'PvP ', 'PvE ', 'RP '
  ];
  for (const prefix of junkPrefixes) {
    if (clean.startsWith(prefix)) clean = clean.slice(prefix.length).trim();
  }
  const parts = clean.split(' ');
  if (parts.length > 3) clean = parts.slice(-2).join(' ');
  return clean;
}

// Ultra-flexible text parser (Classic ke liye)
function parseTextToServers(rawText) {
  const servers = [];
  const cleanText = rawText.replace(/\r?\n|\r/g, ' ').replace(/\s+/g, ' ').trim();

  // 1. Strict Retail Pattern
  const strictRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(Normal|Roleplaying)\s+(New Players|Low|Medium|High|Full|Locked)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\s+(United States|Brazil|Oceanic|Latin America|German|English|French|Spanish|Russian|Italian|Korea|Taiwan|Global)/g;

  let match;
  while ((match = strictRegex.exec(cleanText)) !== null) {
    const realmName = cleanRealmName(match[1]);
    if (realmName.length > 1) {
      servers.push({ status: 'Up', realmName, type: match[2], population: match[3], timezone: match[4], category: match[5] });
    }
  }

  // 2. Flexible Pattern (Name + Type + Timezone, bina Population/Country)
  if (servers.length === 0) {
    const flexRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(Normal|Roleplaying)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})/g;
    while ((match = flexRegex.exec(cleanText)) !== null) {
      const realmName = cleanRealmName(match[1]);
      if (realmName.length > 1) {
        servers.push({ status: 'Up', realmName, type: match[2], population: 'Unknown', timezone: match[3], category: 'Unknown' });
      }
    }
  }

  // 3. Ultra-flex (sirf Name + Timezone)
  if (servers.length === 0) {
    const tzRegex = /([A-Za-z][A-Za-z0-9'\-\. ]{1,40}?)\s+(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})/g;
    while ((match = tzRegex.exec(cleanText)) !== null) {
      const realmName = cleanRealmName(match[1]);
      if (realmName.length > 1) {
        servers.push({ status: 'Up', realmName, type: 'Normal', population: 'Unknown', timezone: match[2], category: 'Unknown' });
      }
    }
  }

  const uniqueMap = new Map();
  for (const s of servers) uniqueMap.set(s.realmName, s);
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
      await page.setViewport({ width: 1366, height: 900 });

      try {
        await page.goto(item.url, { waitUntil: 'networkidle2', timeout: 60000 });

        // Extra wait for Classic (React lazy render)
        await new Promise(r => setTimeout(r, item.version === 'classic' ? 12000 : 8000));

        // Scroll down to trigger lazy load
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await new Promise(r => setTimeout(r, 3000));
        await page.evaluate(() => window.scrollTo(0, 0));

        // DOM Extraction
        let domServers = await page.evaluate(() => {
          const servers = [];
          const allElements = document.querySelectorAll('div, tr, li');

          for (const el of allElements) {
            const text = el.innerText || '';
            if (text.length < 15 || text.length > 300) continue;

            const hasType = /\b(Normal|Roleplaying)\b/.test(text);
            const hasPop = /\b(New Players|Low|Medium|High|Full|Locked)\b/.test(text);
            const hasTz = /\b(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})\b/.test(text);

            // Classic me kabhi sirf Type + Tz hota hai
            if ((hasType && hasPop) || (hasType && hasTz) || (hasPop && hasTz)) {
              const children = Array.from(el.children);
              if (children.length >= 3 && children.length <= 12) {
                const childTexts = children.map(c => (c.innerText || '').trim());
                const typeIdx = childTexts.findIndex(t => /^(Normal|Roleplaying)$/.test(t));
                const popIdx = childTexts.findIndex(t => /^(New Players|Low|Medium|High|Full|Locked)$/.test(t));
                const tzIdx = childTexts.findIndex(t => /^(CST|PST|MST|EST|CET|KST|AEDT|GMT[+-]\d{2}:\d{2})$/.test(t));

                const firstKnownIdx = [typeIdx, popIdx, tzIdx].filter(i => i !== -1).sort((a, b) => a - b)[0];

                let realmName = '';
                for (let i = 0; i < firstKnownIdx; i++) {
                  if (childTexts[i] && childTexts[i].length > 1 && childTexts[i] !== 'View' && !/^\d+$/.test(childTexts[i])) {
                    realmName = childTexts[i];
                    break;
                  }
                }

                if (realmName) {
                  const hasDown = el.querySelector('[class*="down"], [class*="red"], .icon-down');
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

          const unique = [];
          const seen = new Set();
          for (const s of servers) {
            const key = s.realmName.toLowerCase();
            if (!seen.has(key)) { seen.add(key); unique.push(s); }
          }
          return unique;
        });

        let finalServers = domServers;
        let rawTextForDebug = '';

        if (finalServers.length < 5) {
          console.log(`⚠️ DOM se sirf ${finalServers.length} servers mile, Text Parser use kar raha hu...`);
          rawTextForDebug = await page.evaluate(() => document.body.innerText);
          finalServers = parseTextToServers(rawTextForDebug);
        }

        const finalData = {
          gameVersion: item.versionName,
          regionName: item.regionName,
          lastUpdated: Date.now(),
          totalServers: finalServers.length,
          servers: finalServers
        };

        if (finalServers.length === 0) {
          finalData.rawText = rawTextForDebug || await page.evaluate(() => document.body.innerText);
          finalData.note = "Classic structure mismatch - rawText saved for debugging";
          console.log("❌ 0 servers mile! RawText preview:", finalData.rawText.slice(0, 800));
        } else {
          console.log(`✅ Structured data ready! ${finalServers.length} servers mile.`);
        }

        const firebasePath = `wow_status/${item.version}/${item.region}.json`;
        await axios.put(`${FIREBASE_URL}/${firebasePath}`, finalData, { timeout: 15000 });
        console.log(`✅ Data save ho gaya: ${firebasePath}`);

      } catch (innerError) {
        console.error(`❌ Error (${item.versionName} - ${item.regionName}):`, innerError.message);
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
