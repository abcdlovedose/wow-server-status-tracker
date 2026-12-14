const puppeteer = require('puppeteer-core');
const axios = require('axios');

const FIREBASE_URL = process.env.FIREBASE_URL;

const gameData = [
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'americas', regionName: 'Americas & Oceania', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/us/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'europe', regionName: 'Europe', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/eu/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'korea', regionName: 'Korea', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/kr/server-status' },
  { version: 'retail', versionName: 'Retail / Modern WoW', region: 'taiwan', regionName: 'Taiwan', url: 'https://worldofwarcraft.blizzard.com/en-us/worldsoul/tw/server-status' },
  { version: 'classic', versionName: 'WoW Classic', region: 'americas', regionName: 'Americas & Oceania', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/us/server-status' },
  { version: 'classic', versionName: 'WoW Classic', region: 'europe', regionName: 'Europe', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/eu/server-status' },
  { version: 'classic', versionName: 'WoW Classic', region: 'korea', regionName: 'Korea', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/kr/server-status' },
  { version: 'classic', versionName: 'WoW Classic', region: 'taiwan', regionName: 'Taiwan', url: 'https://worldofwarcraft.blizzard.com/en-us/classic1x/tw/server-status' }
];

// Text parser jo "View" delimiter aur patterns ko samajhta hai
function parseTextToServers(rawText) {
  const servers = [];
  // "View" ko delimiter maan kar split karo
  const blocks = rawText.split('View');
  
  for (let i = 0; i < blocks.length - 1; i++) {
    let block = blocks[i].trim();
    // Pichle block ke baad "View" hai, toh agle block ka pehla part realm name hoga
    // Lekin current block me pichle server ka data hai, aur next block ka realm name start hoga
  }
  
  // Better approach: Regex se pattern match karo
  // Pattern: RealmName (letters, spaces, apostrophes, hyphens) followed by Type (Normal/Roleplaying) followed by Population
  const text = rawText.replace(/\s+/g, ' ');
  
  // Regex: (Realm Name) (Normal|Roleplaying) (New Players|Low|Medium|High|Full|Locked)
  const regex = /([A-Za-z0-9'\-\. ]+?)\s+(Normal|Roleplaying)\s+(New Players|Low|Medium|High|Full|Locked)/g;
  
  let match;
  while ((match = regex.exec(text)) !== null) {
    const realmName = match[1].trim();
    const type = match[2];
    const population = match[3];
    
    // Realm name me se agar koi prefix chipka hai (jaise View), toh clean karo
    const cleanRealm = realmName.replace(/^.*View/, '').trim();
    
    if (cleanRealm && cleanRealm.length > 1 && !cleanRealm.includes('Status')) {
      servers.push({
        status: 'Up', // Green tick nahi aa raha text me, default Up
        realmName: cleanRealm,
        type: type,
        population: population,
        timezone: '', // Text me nahi mil raha easily, DOM se aayega
        category: ''
      });
    }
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

        // Step 1: Exact DOM structure dhoondo
        const domServers = await page.evaluate(() => {
          const result = [];
          
          // Blizzard ke page par rows aksar div structure me hote hain
          // Har row me 6 children/columns hote hain
          // Hum un elements ko dhoondhte hain jinke andar "Normal" ya "Roleplaying" text ho
          const allDivs = document.querySelectorAll('div');
          
          // Filter: aise divs jinke direct children me status icon, realm, type, pop, tz, category ho
          // Ya phir jo rows ki tarah behave karte hain
          for (const div of allDivs) {
            const text = div.innerText || '';
            // Row ka size chhota hota hai (ek server ka data)
            if (text.length > 20 && text.length < 200) {
              // Check karo ki isme "Normal" ya "Roleplaying" hai aur "United States" / "Korea" etc
              const hasType = /\b(Normal|Roleplaying)\b/.test(text);
              const hasPop = /\b(New Players|Low|Medium|High|Full|Locked)\b/.test(text);
              
              if (hasType && hasPop) {
                // Is div ke andar ke children (cells) nikaalo
                const children = Array.from(div.children).map(c => (c.innerText || '').trim());
                
                if (children.length >= 4) {
                  // Status icon check (green tick) - svg ya img
                  const hasStatusIcon = div.querySelector('svg, img, [class*="status"]');
                  
                  result.push({
                    status: hasStatusIcon ? 'Up' : 'Unknown',
                    realmName: children[0] || '',
                    type: children[1] || '',
                    population: children[2] || '',
                    timezone: children[3] || '',
                    category: children[4] || ''
                  });
                }
              }
            }
          }
          
          // Duplicate rows hatao (agar nested divs se same data aaya ho)
          const unique = [];
          const seen = new Set();
          for (const s of result) {
            const key = s.realmName + '|' + s.type;
            if (!seen.has(key) && s.realmName.length > 1) {
              seen.add(key);
              unique.push(s);
            }
          }
          
          return unique;
        });

        let finalServers = domServers;

        // Step 2: Agar DOM fail, toh text parser use karo
        if (finalServers.length === 0) {
          console.log("⚠️ DOM se nahi mila, text parser use kar raha hu...");
          const rawText = await page.evaluate(() => document.body.innerText);
          finalServers = parseTextToServers(rawText);
        }

        // Step 3: Agar ab bhi 0, toh raw text save karo taaki debug kar sakein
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
        }

        console.log(`✅ Structured data ready! ${finalServers.length} servers mile`);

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
