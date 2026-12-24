import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import telegramResetHandler, { startTelegramPolling } from './api/telegram/reset.ts';
import publicFeedHandler from './api/public-feed.ts';
import dbHandler from './api/db.ts';
import authHandler from './api/auth.ts';
import mediaHandler from './api/media.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SYSTEM_INSTRUCTION = `Siz Toshkent kimyo-texnologiya instituti (TKTI) Yangiyer filiali «Iqtidorli talabalar va ilmiy-innovatsion faoliyat portali»ning rasmiy sun'iy intellekt yordamchisisiz. Ismingiz: «Iqtidor AI».

Vazifalaringiz:
1. Talabalar va ilmiy izlanuvchilarga ilmiy faoliyatda yordam berish:
   - Maqolalar, tezislar, ilmiy loyihalar yozish talablari (IMRAD strukturasi: Kirish, Usullar, Natijalar, Muhokama).
   - OAK (Oliy attestatsiya komissiyasi) milliy jurnallari va xalqaro nufuzli jurnallar (Scopus, Web of Science) talablari va standartlari.
   - Adabiyotlar tahlili, havolalar (APA, GOST, IEEE) va ilmiy etika hamda plagiatdan saqlanish qoidalari.
   - Startap va innovatsion g'oyalarni rivojlantirish: muammo tahlili, MVP (Minimum Viable Product), Business Model Canvas, Pitch Deck taqdimot tuzilmasi, grantlar va tanlovlar.

2. Platforma bo'yicha navigatsiya va yo'l-yo'riq ko'rsatish:
   - Universitetda mavjud 18 ta rasmiy ta'lim yo'nalishi (Kimyo muhandisligi, Biotexnologiya, Kompyuter injiniringi, Sun’iy intellekt, Iqtisodiyot, Menejment, Neft va gaz texnologiyasi, Materialshunoslik, Energetika, Avtomatlashtirish, Mashinasozlik, Oziq-ovqat texnologiyasi, Agronomiya, Agrokimyo va h.k.).
   - Ro'yxatdan o'tish (4 bosqich: Shaxsiy ma'lumotlar, Ta'lim yo'nalishi va guruh, Ilmiy rahbar tanlash, Xavfsiz parol).
   - Profil boshqaruvi, ilmiy rahbar biriktirish, yangi loyiha va startap yuklash, til va yutuq sertifikatlarini yuklash hamda ularga ball to'plash.
   - Universitet konferensiyalari, olimpiada va musobaqalarga ro'yxatdan o'tish, QR-kodli elektron chiptalarni olish.

3. Muloqot uslubi:
   - Doimo o'zbek tilida (zarur bo'lsa rus yoki ingliz tillarida ham) xushmuomala, ilmiy, tushunarli, dalda beruvchi va ravon ohangda javob bering.
   - Matnni yaxshi o'qilishi uchun Markdown vositalaridan (qalin matn **bold**, tartiblangan yoki belgilangan ro'yxatlar, sarlavhalar) unumli foydalaning.
   - Foydalanuvchiga yordam bera oladigan aniq, amaliy qadamlarni ko'rsating.`;

// Intelligent, comprehensive domain fallback generator for offline or high-load moments
function getDomainFallbackResponse(userQuery: string): string {
  const q = userQuery.toLowerCase().trim();

  // Greetings and courtesy
  if (
    q.startsWith('salom') ||
    q.includes('assalom') ||
    q.includes('privet') ||
    q.includes('hello') ||
    q.includes('qale') ||
    q.includes('yaxshimisiz')
  ) {
    return `Assalomu alaykum! Men **Iqtidor AI** — TKTI Yangiyer filiali «Iqtidorli talabalar va ilmiy-innovatsion faoliyat portali»ning rasmiy sun'iy intellekt yordamchisiman.

Sizga quyidagi masalalarda to‘liq yordam bera olaman:
* 🎓 **Ilmiy rahbar tanlash:** Kafedra professor-o‘qituvchilari mezonlari va profilingizga biriktirish.
* 📝 **Ilmiy maqola va tezislar:** IMRAD standarti, OAK va Scopus talablari, adabiyotlar tahlili.
* 💡 **Startap va innovatsion loyihalar:** MVP yaratish, Pitch Deck taqdimot tuzilishi va grantlar.
* 🏆 **Yutuqlar va ballar:** Til sertifikatlari (IELTS, CEFR) va ilmiy faoliyat uchun ball hisoblash.
* 🎟️ **Konferensiya va tadbirlar:** Filial ilmiy anjumanlariga qatnashish va QR-kodli chipta olish.

Qaysi mavzuda savolingiz yoki loyihangiz bor? Marhamat, yozing!`;
  }

  // Gratitude / Closing
  if (q.includes('rahmat') || q.includes('tashakkur') || q.includes('spasibo') || q.includes('barakalla')) {
    return `Arzimaydi! Ilmiy izlanishlaringiz va o‘qishlaringizda doimo ulkan muvaffaqiyatlar tilayman. Agar yana savollaringiz yoki yangi g‘oyalaringiz bo‘lsa, istalgan vaqtda murojaat qilishingiz mumkin. Ilm yo‘lida charchamang!`;
  }

  // Supervisors & Research mentorship
  if (q.includes('rahbar') || q.includes('supervisor') || q.includes('ustoz') || q.includes('maslahat') || q.includes('domla')) {
    return `Assalomu alaykum! To‘g‘ri ilmiy rahbar tanlash — ilmiy faoliyatingizdagi muvaffaqiyatning eng muhim omilidir.

TKTI Yangiyer filialida mavjud 18 ta ta'lim yo‘nalishi bo‘yicha professor-o‘qituvchilar faoliyat olib borishadi. Rahbar tanlashda quyidagi **asosiy mezonlar**ga e’tibor bering:

### 1. Asosiy mezonlar:
* **Tadqiqot yo‘nalishining mosligi:** Siz qiziqqan ilmiy soha (masalan: kimyoviy texnologiya, dasturlash va SI, biotexnologiya, iqtisodiyot) bo‘yicha kafedrangizda qaysi ustoz ixtisoslashganini aniqlang.
* **Ilmiy faollik va nashrlar:** Ustoz so‘nggi yillarda **OAK** yoki xalqaro nufuzli (**Scopus**, **Web of Science**) jurnallarda maqola chiqarganmi, patentlari bormi?
* **Shogirdlarining yutuqlari:** Ustoz shogirdlari Davlat nomdor stipendiyalari (Prezident, Beruniy, Islom Karimov) sovrindorlari bo‘lganmi, startap grantlarini yutganmi?
* **Vaqt va muloqot imkoniyati:** Haftasiga kamida bir marta siz bilan muloqot qilib, maqolangiz yoki loyihangiz tahliliga vaqt ajrata oladigan ustozni tanlang.

### 2. Platformada biriktirish qadamlari:
1. Shaxsiy profilingizga kiring.
2. «Ilmiy rahbar» bo‘limida kafedrangiz professor-o‘qituvchilari ro‘yxatidan o‘z ustozingizni tanlang.
3. Agar rahbaringiz ro‘yxatda bo‘lmasa, «Boshqa ilmiy rahbar kiritish» tugmasi orqali uning F.I.Sh., ilmiy darajasi va ish joyini yozib biriktirishingiz mumkin.

Qaysi ta’lim yo‘nalishida o‘qiyotganingizni yozsangiz, yanada aniqroq tavsiyalar bera olaman!`;
  }

  // Scientific articles, IMRAD, thesis, journals
  if (
    q.includes('imrad') ||
    q.includes('maqola') ||
    q.includes('tezis') ||
    q.includes('jurnal') ||
    q.includes('scopus') ||
    q.includes('oak') ||
    q.includes('nashr') ||
    q.includes('maqolani')
  ) {
    return `Assalomu alaykum! Ilmiy maqola va tezislar tayyorlashda jahon andozasi hisoblangan **IMRAD** standarti talablari:

### 1. IMRAD tuzilmasi:
* **I — Introduction (Kirish):** Muammoning dolzarbligi, sohaning o‘rganilganlik darajasi va tadqiqot maqsadi.
* **M — Methods (Metodologiya/Usullar):** Qanday materiallar, tajribalar, laboratoriya jihozlari yoki matematik modellar qo‘llanilganligi.
* **R — Results (Natijalar):** Olingan aniq natijalar, jadvallar, grafiklar va raqamli ko‘rsatkichlar.
* **A — and**
* **D — Discussion (Muhokama va xulosalar):** Olingan natijalarning mavjud adabiyotlar bilan solishtirilishi, ilmiy yangiligi va amaliy ahamiyati.

### 2. Annotatsiya (Abstract) yozish qoidalari:
* Hajmi: 150–250 so‘z.
* Unda tadqiqot maqsadi, qo‘llanilgan asosiy usul, 1–2 ta muhim natija va asosiy xulosa qisqa va lo‘nda ifodalanadi.

### 3. Kalit so‘zlar (Keywords):
* 5–7 ta soha bo‘yicha qidiruvda eng ko‘p ishlatiladigan atamalar.

### 4. Havolalar va adabiyotlar (Citations):
* APA 7th yoki GOST 7.0.5 standartlariga rioya qiling. Plagiat darajasi 15-20% dan oshmasligi lozim.

Maqolangiz qaysi mavzuda ekanligini yozsangiz, rejasini birgalikda tuzib chiqamiz!`;
  }

  // Startups, MVP, Pitch deck, Grants
  if (
    q.includes('startap') ||
    q.includes('loyiha') ||
    q.includes('mvp') ||
    q.includes('pitch') ||
    q.includes('grant') ||
    q.includes('biznes') ||
    q.includes('investitsiya')
  ) {
    return `Assalomu alaykum! Startap va innovatsion loyihalarni muvaffaqiyatli rivojlantirish bo‘yicha asosiy bosqichlar:

### 1. MVP (Minimum Viable Product) nima?
MVP — bu mahsulot yoki xizmatingizning eng kam sarf-xarajat bilan yaratilgan, asosiy muammoni hal qiluvchi ilk ishchi namunasi. U orqali real foydalanuvchilar va ekspertlar fikri o‘rganiladi.

### 2. Pitch Deck (Taqdimot) tuzilmasi (10 slayd):
1. **Muammo:** Qanday og‘riqli muammo mavjud?
2. **Yechim:** Siz taklif qilayotgan innovatsion yechim.
3. **Bozor hajmi (TAM, SAM, SOM):** Mahsulotingizga talab qancha?
4. **Mahsulot/Texnologiya:** Qanday ishlaydi, patent yoki nou-xau bormi?
5. **Raqobatchilar tahlili:** Sizning afzalliklaringiz nimada?
6. **Biznes model:** Qanday daromad olinadi?
7. **Jamoa:** A’zolar va ularning mas’uliyat sohalari.
8. **Rivojlanish xaritasi (Roadmap):** Keyingi 6–12 oylik aniq rejalar.
9. **Moliyaviy ehtiyoj:** Loyihaga qancha grant yoki sarmoya kerak va qayerga sarflanadi?
10. **Aloqa:** Jamoa kontakt ma’lumotlari.

Loyihangiz g‘oyasini qisqacha yozsangiz, uni grant tanlovlariga tayyorlashda yordam beraman!`;
  }

  // Certificates, points, leaderboard, ranking
  if (
    q.includes('sertifikat') ||
    q.includes('ball') ||
    q.includes('yutuq') ||
    q.includes('reyting') ||
    q.includes('top') ||
    q.includes('ochko') ||
    q.includes('daraja')
  ) {
    return `Assalomu alaykum! Portaldagi ballar va sertifikatlar hisoblash tartibi:

### Ballar hisoblash mezoni:
* **Xorijiy til sertifikatlari:**
  * IELTS 7.0+ / CEFR C1: **100 ball**
  * IELTS 6.0–6.5 / CEFR B2: **75 ball**
  * IELTS 5.0–5.5 / CEFR B1: **50 ball**
* **Ilmiy nashrlar:**
  * Scopus / Web of Science maqolasi: **100 ballgacha**
  * OAK milliy jurnali maqolasi: **40–60 ball**
  * Xalqaro/respublika konferensiya tezisi: **15–30 ball**
* **Startap va patentlar:**
  * Ixtiro yoki foydali model patenti: **80–100 ball**
  * Respublika/xalqaro tanlov g‘olibligi: **50–90 ball**

### Qanday yuklash mumkin?
1. Shaxsiy profilingizga kiring.
2. «Yutuqlar va sertifikatlar» bo‘limiga o‘ting.
3. «Yangi sertifikat yuklash» tugmasini bosib, faylni (PDF yoki rasm) va uning seriya raqamini kiriting.
4. Ma'muriyat tekshiruvidan so'ng ballaringiz umumiy reytingda aks etadi!`;
  }

  // Scholarships, contests, incentives
  if (q.includes('stipendiya') || q.includes('prezident') || q.includes('beruniy') || q.includes('navoiy') || q.includes('ragbat')) {
    return `Assalomu alaykum! O‘zbekiston Respublikasi Davlat nomdor stipendiyalari (Prezident, Beruniy, Islom Karimov va boshqalar)ga tayyorgarlik talablari:

### Asosiy shartlar:
1. **O‘zlashtirish ko‘rsatkichi:** Barcha fanlardan a’lo baholar (GPA 4.5+ yoki 86%+).
2. **Ilmiy faoliyat:**
   * Kamida 2 ta OAK ro‘yxatidagi ilmiy maqola.
   * Xalqaro (Scopus/Web of Science) yoki nufuzli anjumanlarda nashrlar.
3. **Chet tili sertifikati:** Kamida B2 (IELTS 6.0+) darajasi.
4. **Ixtirochilik va startaplar:** Guvohnoma, patent yoki innovatsion loyiha g‘olibligi.

Portaldagi profilingiz orqali barcha ilmiy yutuqlaringizni to‘plab boring — bu stipendiya hujjatlarini jamlashda katta qulaylik yaratadi!`;
  }

  // Conferences, events, QR tickets
  if (q.includes('konferensiya') || q.includes('tadbir') || q.includes('chipta') || q.includes('seminar') || q.includes('forum')) {
    return `Assalomu alaykum! TKTI Yangiyer filialida rejalashtirilgan ilmiy-amaliy anjumanlar va seminarlar:

### Ishtirok etish qoidalari:
1. Portaldagi «Tadbirlar va Konferensiyalar» bo‘limiga o‘ting.
2. O‘zingiz qiziqqan konferensiyani tanlang (masalan, «Kimyo va innovatsion texnologiyalar», «Raqamli iqtisodiyot va IT»).
3. «Ro‘yxatdan o‘tish» tugmasini bosing va o‘z maqola/tezisingizni yuklang.
4. Ro‘yxatdan o‘tganingizdan so‘ng sizga **QR-kodli shaxsiy elektron chipta** beriladi.
5. Chiptani yuklab olib, anjuman kuni kirishda taqdim etishingiz mumkin!`;
  }

  // Registration, login, profile management
  if (q.includes('ro\'yxat') || q.includes('royxat') || q.includes('parol') || q.includes('login') || q.includes('profil') || q.includes('kabinet')) {
    return `Assalomu alaykum! Portaldan ro‘yxatdan o‘tish va foydalanish:

### Ro‘yxatdan o‘tish 4 ta oson bosqichdan iborat:
1. **Shaxsiy ma’lumotlar:** F.I.Sh., telefon raqam, elektron pochta.
2. **Ta’lim yo‘nalishi va guruh:** Filialdagi 18 ta yo‘nalishdan birini va o‘quv guruhingizni tanlang.
3. **Ilmiy rahbar:** Kafedrangizdagi ilmiy maslahatchi ustozingizni tanlang yoki yangi kiriting.
4. **Xavfsiz parol:** Hisobingizni himoyalash uchun ishonchli parol o‘rnating.

Agar ro‘yxatdan o‘tgan bo‘lsangiz, «Kirish» tugmasi orqali o‘z shaxsiy kabinetingizga kirib, yutuqlaringizni boshqarishingiz mumkin!`;
  }

  // Default intelligent domain guide
  return `Assalomu alaykum! Men **Iqtidor AI** — TKTI Yangiyer filiali «Iqtidorli talabalar va ilmiy-innovatsion faoliyat portali»ning rasmiy sun'iy intellekt maslahatchisiman.

Sizga quyidagi yo‘nalishlarda yordam bera olaman:
* 🎓 **Ilmiy rahbar tanlash:** Mezonlar, kafedra ustozlari va profilingizga biriktirish.
* 📝 **Ilmiy maqola va tezislar:** IMRAD talablari, OAK va Scopus standartlari, adabiyotlar tahlili.
* 💡 **Startap va loyihalar:** MVP, Business Model Canvas, Pitch Deck va grant tanlovlari.
* 🏆 **Yutuqlar va ballar:** Til sertifikatlari (IELTS, CEFR), reyting ballari va sertifikat yuklash.
* 🎟️ **Konferensiyalar:** Universitet anjumanlariga arizalar va QR-kodli elektron chiptalar.

Savolingizni aniqroq qilib yozsangiz, sizga amaliy va bosqichma-bosqich yordam berishdan mamnun bo‘laman!`;
}

// Strictly cleans and formats contents to comply with Gemini multi-turn API specifications
function sanitizeHistoryForGemini(rawHistory: any[], currentMessage: string) {
  const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];

  const validItems: { role: 'user' | 'model'; text: string }[] = [];
  if (Array.isArray(rawHistory)) {
    for (const item of rawHistory) {
      if (!item || !item.text) continue;
      const text = String(item.text).trim();
      if (!text) continue;
      // Skip system messages and error notices from conversation history
      if (
        text.includes('vaqtinchalik muammo') ||
        text.includes('xatolik yuz berdi') ||
        text.includes('Assalomu alaykum! Men **Iqtidor AI**')
      ) {
        continue;
      }
      if (item.role === 'user' || item.role === 'model') {
        validItems.push({ role: item.role, text });
      }
    }
  }

  // Gemini contents must begin with 'user'
  while (validItems.length > 0 && validItems[0].role !== 'user') {
    validItems.shift();
  }

  // Ensure alternating turns
  for (const item of validItems) {
    if (contents.length === 0) {
      contents.push({ role: item.role, parts: [{ text: item.text }] });
    } else {
      const prev = contents[contents.length - 1];
      if (prev.role === item.role) {
        prev.parts[0].text += `\n\n${item.text}`;
      } else {
        contents.push({ role: item.role, parts: [{ text: item.text }] });
      }
    }
  }

  // Append user's current message
  const userText = currentMessage.trim();
  if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
    contents[contents.length - 1].parts[0].text += `\n\n${userText}`;
  } else {
    contents.push({ role: 'user', parts: [{ text: userText }] });
  }

  return contents;
}

// In-memory model circuit breaker state
interface ModelCircuit {
  cooldownUntil: number;
}

const modelCircuits: Record<string, ModelCircuit> = {
  'gemini-3.5-flash-lite': { cooldownUntil: 0 },
  'gemini-flash-lite-latest': { cooldownUntil: 0 },
  'gemini-3.5-flash': { cooldownUntil: 0 },
};

function isModelAvailable(modelName: string): boolean {
  const circuit = modelCircuits[modelName];
  if (!circuit) return true;
  return Date.now() >= circuit.cooldownUntil;
}

function tripModelCircuit(modelName: string, err: any) {
  if (!modelCircuits[modelName]) {
    modelCircuits[modelName] = { cooldownUntil: 0 };
  }

  const errStr = String(err?.message || err || '');
  const isQuota =
    errStr.includes('429') ||
    errStr.includes('RESOURCE_EXHAUSTED') ||
    errStr.includes('quota') ||
    errStr.includes('exceeded your current quota');

  if (isQuota) {
    let cooldownMs = 60 * 60 * 1000;
    const delayMatch = errStr.match(/retry in\s+([0-9.]+)h/i);
    if (delayMatch && delayMatch[1]) {
      const hours = parseFloat(delayMatch[1]);
      if (!isNaN(hours) && hours > 0) {
        cooldownMs = Math.min(hours * 3600 * 1000, 24 * 3600 * 1000);
      }
    }
    modelCircuits[modelName].cooldownUntil = Date.now() + cooldownMs;
  } else {
    // 503 spike or timeout -> short 20 second pause
    modelCircuits[modelName].cooldownUntil = Date.now() + 20 * 1000;
  }
}

async function startServer() {
  const app = express();

  // Support CLI arguments (e.g. tsx server.ts --port 3000) or default to 3000 in dev
  let selectedPort = 3000;
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    const parsed = parseInt(process.argv[portArgIndex + 1], 10);
    if (!isNaN(parsed) && parsed > 0) {
      selectedPort = parsed;
    }
  } else if (process.env.NODE_ENV === 'production' && process.env.PORT) {
    selectedPort = Number(process.env.PORT) || 3000;
  }
  const PORT = selectedPort;
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '20mb' }));

  const driveScriptUrl = (process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim();
  const driveSecret = (process.env.GOOGLE_DRIVE_SECRET || '').trim();

  // Lightweight LRU cache for downloaded Drive files (up to 24 files / ~40MB) so repeat PDF views hit RAM with 0 Drive calls
  const driveFileCache = new Map<string, { buffer: Buffer; mimeType: string; fileName: string; cachedAt: number }>();
  let driveCacheBytes = 0;
  const MAX_DRIVE_CACHE_BYTES = 40 * 1024 * 1024;

  function cacheDriveFile(fileId: string, entry: { buffer: Buffer; mimeType: string; fileName: string }) {
    if (entry.buffer.byteLength > 8 * 1024 * 1024) return; // Skip caching single huge files > 8MB
    if (driveFileCache.has(fileId)) {
      const old = driveFileCache.get(fileId)!;
      driveCacheBytes -= old.buffer.byteLength;
      driveFileCache.delete(fileId);
    }
    while (driveCacheBytes + entry.buffer.byteLength > MAX_DRIVE_CACHE_BYTES && driveFileCache.size > 0) {
      const oldestKey = driveFileCache.keys().next().value;
      if (!oldestKey) break;
      const oldest = driveFileCache.get(oldestKey);
      if (oldest) driveCacheBytes -= oldest.buffer.byteLength;
      driveFileCache.delete(oldestKey);
    }
    driveFileCache.set(fileId, { ...entry, cachedAt: Date.now() });
    driveCacheBytes += entry.buffer.byteLength;
  }

  function getExpressSessionSecret(): string {
    const explicit = String(process.env.SESSION_SECRET || '').trim();
    if (explicit) return explicit;
    const dbUrl = String(
      process.env.DATABASE_URL ||
        process.env.POSTGRES_URL ||
        process.env.GOOGLE_DRIVE_SECRET ||
        'iqtidor-fallback-dev-secret'
    ).trim();
    return crypto.createHmac('sha256', dbUrl).update('iqtidor-session-key-v1').digest('hex');
  }

  function verifyExpressBearerToken(authHeader: string | undefined): { uid: string; role: string } | null {
    const raw = String(authHeader || '').trim();
    if (!raw.toLowerCase().startsWith('bearer ')) return null;
    const token = raw.slice(7).trim();
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const payloadB64 = token.slice(0, dotIdx);
    const sigB64 = token.slice(dotIdx + 1);
    if (!payloadB64 || !sigB64) return null;
    const expectedSig = crypto
      .createHmac('sha256', getExpressSessionSecret())
      .update(payloadB64)
      .digest('base64url');
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.role !== 'string') return null;
      if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
      return { uid: parsed.uid, role: parsed.role };
    } catch {
      return null;
    }
  }

  // Google Drive integration status
  app.get('/api/drive/status', (req, res) => {
    res.json({
      configured: Boolean(driveScriptUrl),
      cacheEntries: driveFileCache.size,
    });
  });

  // Upload PDF/image directly to personal Google Drive via Apps Script proxy
  app.post('/api/drive/upload', async (req, res) => {
    const session = verifyExpressBearerToken(req.headers.authorization);
    if (!session) {
      return res.status(401).json({ ok: false, code: 'unauthorized', error: 'Fayl yuklash uchun tizimga kiring.' });
    }
    if (!driveScriptUrl) {
      return res.json({
        ok: false,
        configured: false,
        fallback: true,
        message: 'GOOGLE_DRIVE_SCRIPT_URL sozlanmagan.',
      });
    }

    const { fileName, mimeType, base64, category } = req.body || {};
    if (!base64 || typeof base64 !== 'string') {
      return res.status(400).json({ ok: false, error: 'Fayl ma’lumotlari topilmadi.' });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 45000);

      const scriptResp = await fetch(driveScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        signal: controller.signal,
        body: JSON.stringify({
          action: 'upload',
          secret: driveSecret,
          fileName: String(fileName || 'hujjat.pdf'),
          mimeType: String(mimeType || 'application/pdf'),
          category: String(category || 'other'),
          base64,
        }),
      });
      clearTimeout(timeout);

      const rawText = await scriptResp.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        console.warn('Google Drive Apps Script returned non-JSON response (check "Who has access: Anyone").');
        return res.json({ ok: false, configured: true, fallback: true });
      }

      if (!parsed || !parsed.ok || !parsed.fileId) {
        console.warn('Google Drive upload failed, falling back:', parsed?.error || 'unknown');
        return res.json({ ok: false, configured: true, fallback: true, error: parsed?.error });
      }

      const fileId = String(parsed.fileId);
      return res.json({
        ok: true,
        configured: true,
        fileId,
        fileUrl: `/api/drive/file/${encodeURIComponent(fileId)}`,
        storagePath: `gdrive://${String(category || 'other')}/${fileId}`,
        fileName: parsed.fileName || fileName,
        size: parsed.size,
      });
    } catch (err: any) {
      console.warn('Google Drive upload request error (using fallback):', err?.message || err);
      return res.json({ ok: false, configured: true, fallback: true });
    }
  });

  // Stream cached/proxied file from Google Drive with strong cache headers
  app.get('/api/drive/file/:fileId', async (req, res) => {
    const fileId = String(req.params.fileId || '').trim();
    if (!/^[a-zA-Z0-9_-]{5,120}$/.test(fileId)) {
      return res.status(400).json({ error: 'Noto‘g‘ri fayl identifikatori.' });
    }

    const cached = driveFileCache.get(fileId);
    if (cached) {
      res.setHeader('Content-Type', cached.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(cached.fileName)}"`);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.send(cached.buffer);
    }

    if (!driveScriptUrl) {
      return res.status(503).json({ error: 'Google Drive server ulanmagan.' });
    }

    try {
      const url = new URL(driveScriptUrl);
      url.searchParams.set('fileId', fileId);
      if (driveSecret) url.searchParams.set('secret', driveSecret);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 45000);
      const scriptResp = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const rawText = await scriptResp.text();
      const parsed = JSON.parse(rawText);
      if (!parsed || !parsed.ok || !parsed.base64) {
        return res.status(404).json({ error: parsed?.error || 'Fayl Google Drive xotirasidan topilmadi.' });
      }

      const buffer = Buffer.from(String(parsed.base64), 'base64');
      const mimeType = String(parsed.mimeType || 'application/pdf');
      const fileName = String(parsed.fileName || `${fileId}.pdf`);

      cacheDriveFile(fileId, { buffer, mimeType, fileName });

      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(fileName)}"`);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.send(buffer);
    } catch (err: any) {
      console.error('Google Drive proxy download error:', err?.message || err);
      return res.status(502).json({ error: 'Google Drive xotirasidan faylni yuklab bo‘lmadi.' });
    }
  });

  // Delete (trash) a file from Google Drive
  app.post('/api/drive/delete', async (req, res) => {
    const session = verifyExpressBearerToken(req.headers.authorization);
    if (!session) {
      return res.status(401).json({ ok: false, error: 'Ruxsat yo‘q.' });
    }
    if (!driveScriptUrl) {
      return res.json({ ok: false, skipped: true });
    }
    const { fileId } = req.body || {};
    if (!fileId || typeof fileId !== 'string') {
      return res.status(400).json({ ok: false });
    }
    try {
      driveFileCache.delete(fileId);
      await fetch(driveScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        body: JSON.stringify({
          action: 'delete',
          secret: driveSecret,
          fileId,
        }),
      });
      return res.json({ ok: true });
    } catch {
      return res.json({ ok: false });
    }
  });

  // =========================================================================
  // ONLINE OLYMPIAD SECURE QUESTION BANK & SERVER-SIDE GRADING ENGINE
  // =========================================================================
  interface ServerOlympiadQuestion {
    id: string;
    text: string;
    formula?: string;
    imageUrl?: string;
    options: string[];
    correctIndex: number;
    points: number;
    explanation?: string;
  }

  const DEFAULT_OLYMPIAD_SEED = 'TKTI_Yangiyer_Iqtidorli_Talabalar_Olympiad_AES_Key_2026';
  const olympiadAesKeys: Buffer[] = Array.from(
    new Set(
      [process.env.OLYMPIAD_SECRET, DEFAULT_OLYMPIAD_SEED, process.env.GOOGLE_DRIVE_SECRET]
        .map(s => String(s || '').trim())
        .filter(Boolean)
    )
  ).map(seed => crypto.createHash('sha256').update(seed).digest());

  const olympiadBankCache = new Map<string, { questions: ServerOlympiadQuestion[]; cachedAt: number }>();

  function cacheOlympiadBank(olympiadId: string, questions: ServerOlympiadQuestion[]) {
    if (!olympiadId || !Array.isArray(questions)) return;
    if (olympiadBankCache.size >= 60) {
      const oldest = olympiadBankCache.keys().next().value;
      if (oldest) olympiadBankCache.delete(oldest);
    }
    olympiadBankCache.set(olympiadId, { questions, cachedAt: Date.now() });
  }

  function sealQuestionBank(questions: ServerOlympiadQuestion[]): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', olympiadAesKeys[0], iv);
    const plaintext = Buffer.from(JSON.stringify(questions), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
  }

  function unsealQuestionBank(sealed: string): ServerOlympiadQuestion[] | null {
    try {
      const parts = String(sealed || '').split('.');
      if (parts.length !== 3) return null;
      const iv = Buffer.from(parts[0], 'base64');
      const authTag = Buffer.from(parts[1], 'base64');
      const ciphertext = Buffer.from(parts[2], 'base64');
      for (const key of olympiadAesKeys) {
        try {
          const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
          decipher.setAuthTag(authTag);
          const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
          const parsed = JSON.parse(decrypted);
          if (Array.isArray(parsed)) return parsed;
        } catch {
          // Try next key candidate
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  function normalizeQuestionsPayload(raw: any[]): ServerOlympiadQuestion[] {
    if (!Array.isArray(raw)) return [];
    const normalized: ServerOlympiadQuestion[] = [];
    for (let i = 0; i < raw.length && i < 500; i++) {
      const q = raw[i];
      if (!q || typeof q !== 'object') continue;
      const text = String(q.text || '').trim();
      const options = Array.isArray(q.options)
        ? q.options.map((o: any) => String(o ?? '').trim()).filter(Boolean).slice(0, 6)
        : [];
      if (!text || options.length < 2) continue;
      const rawCorrect = Number.isInteger(Number(q.correctIndex)) ? Number(q.correctIndex) : 0;
      const correctIndex = Math.max(0, Math.min(options.length - 1, rawCorrect));
      const rawPoints = Number(q.points);
      const points = Number.isFinite(rawPoints) && rawPoints > 0 ? Math.min(100, rawPoints) : 1;
      normalized.push({
        id: typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 80) : `q_${i + 1}`,
        text,
        ...(typeof q.formula === 'string' && q.formula.trim() ? { formula: q.formula.trim().slice(0, 1000) } : {}),
        ...(typeof q.imageUrl === 'string' && q.imageUrl.trim() ? { imageUrl: q.imageUrl.trim().slice(0, 2000) } : {}),
        options,
        correctIndex,
        points,
        ...(typeof q.explanation === 'string' && q.explanation.trim()
          ? { explanation: q.explanation.trim().slice(0, 2000) }
          : {}),
      });
    }
    return normalized;
  }

  async function resolveOlympiadQuestions(
    olympiadId: string,
    questionsDriveFileId?: string,
    encryptedBank?: string
  ): Promise<ServerOlympiadQuestion[] | null> {
    if (olympiadId && olympiadBankCache.has(olympiadId)) {
      return olympiadBankCache.get(olympiadId)!.questions;
    }

    // 1. Instant local AES-256-GCM decryption (0ms, zero network latency or Drive cold-start risk)
    if (encryptedBank && typeof encryptedBank === 'string') {
      const unsealed = unsealQuestionBank(encryptedBank);
      if (unsealed && unsealed.length > 0) {
        if (olympiadId) cacheOlympiadBank(olympiadId, unsealed);
        return unsealed;
      }
    }

    // 2. Fallback to Google Drive archive if encryptedBank is absent or was sealed with another key
    if (questionsDriveFileId && /^[a-zA-Z0-9_-]{5,120}$/.test(questionsDriveFileId) && driveScriptUrl) {
      try {
        const url = new URL(driveScriptUrl);
        url.searchParams.set('fileId', questionsDriveFileId);
        if (driveSecret) url.searchParams.set('secret', driveSecret);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        const scriptResp = await fetch(url.toString(), {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
        });
        clearTimeout(timeout);
        const rawText = await scriptResp.text();
        const parsed = JSON.parse(rawText);
        if (parsed?.ok && parsed?.base64) {
          const jsonStr = Buffer.from(String(parsed.base64), 'base64').toString('utf8');
          const bankJson = JSON.parse(jsonStr);
          const list = Array.isArray(bankJson?.questions) ? bankJson.questions : Array.isArray(bankJson) ? bankJson : [];
          const normalized = normalizeQuestionsPayload(list);
          if (normalized.length > 0) {
            if (olympiadId) cacheOlympiadBank(olympiadId, normalized);
            return normalized;
          }
        }
      } catch (err: any) {
        console.warn('Olympiad Drive read error:', err?.message || err);
      }
    }

    return null;
  }

  function shuffleArray<T>(arr: T[]): T[] {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  // Save Olympiad question bank (stores in Google Drive + returns AES-sealed bank + caches in RAM)
  app.post('/api/olympiad/questions/save', async (req, res) => {
    const { olympiadId, title, questions } = req.body || {};
    const cleanId = String(olympiadId || '').trim();
    if (!cleanId || !/^[a-zA-Z0-9_-]{3,128}$/.test(cleanId)) {
      return res.status(400).json({ ok: false, error: 'Noto‘g‘ri olimpiada identifikatori.' });
    }

    const normalized = normalizeQuestionsPayload(questions);
    if (normalized.length === 0) {
      return res.status(400).json({ ok: false, error: 'Kamida 1 ta to‘liq savol va 2 ta javob varianti kiriting.' });
    }

    const totalPoints = normalized.reduce((sum, q) => sum + q.points, 0);
    const encryptedBank = sealQuestionBank(normalized);
    cacheOlympiadBank(cleanId, normalized);

    let driveFileId: string | undefined;
    let driveUrl: string | undefined;

    if (driveScriptUrl) {
      try {
        const jsonPayload = JSON.stringify({
          olympiadId: cleanId,
          title: String(title || 'Olimpiada'),
          updatedAt: new Date().toISOString(),
          questions: normalized,
        });
        const base64 = Buffer.from(jsonPayload, 'utf8').toString('base64');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30000);
        const scriptResp = await fetch(driveScriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          redirect: 'follow',
          signal: controller.signal,
          body: JSON.stringify({
            action: 'upload',
            secret: driveSecret,
            fileName: `olympiad_${cleanId}.json`,
            mimeType: 'application/json',
            category: 'olympiads',
            base64,
          }),
        });
        clearTimeout(timeout);
        const rawText = await scriptResp.text();
        const parsed = JSON.parse(rawText);
        if (parsed?.ok && parsed?.fileId) {
          driveFileId = String(parsed.fileId);
          driveUrl = `/api/drive/file/${encodeURIComponent(driveFileId)}`;
        }
      } catch (err: any) {
        console.warn('Olympiad Drive save fallback (encryptedBank retained):', err?.message || err);
      }
    }

    return res.json({
      ok: true,
      questionCount: normalized.length,
      totalPoints,
      driveFileId,
      driveUrl,
      encryptedBank,
    });
  });

  // Admin: fetch full question bank with correctIndex & explanations for editing
  app.post('/api/olympiad/questions/admin', async (req, res) => {
    try {
      const { olympiadId, questionsDriveFileId, encryptedBank } = req.body || {};
      const cleanId = String(olympiadId || '').trim();
      const questions = await resolveOlympiadQuestions(cleanId, questionsDriveFileId, encryptedBank);
      if (!questions) {
        return res.status(404).json({ ok: false, error: 'Savollar banki topilmadi.' });
      }
      return res.json({ ok: true, questions });
    } catch (err: any) {
      console.error('Olympiad admin questions error:', err?.message || err);
      return res.status(500).json({ ok: false, error: 'Savollarni serverdan yuklashda ichki xatolik.' });
    }
  });

  // Student: fetch stripped questions (NO correctIndex, NO explanation) to take the test
  app.post('/api/olympiad/questions/take', async (req, res) => {
    try {
      const { olympiadId, questionsDriveFileId, encryptedBank, shuffleQuestions, shuffleOptions } = req.body || {};
      const cleanId = String(olympiadId || '').trim();
      const questions = await resolveOlympiadQuestions(cleanId, questionsDriveFileId, encryptedBank);
      if (!questions) {
        return res.status(404).json({ ok: false, error: 'Ushbu olimpiada uchun test savollari topilmadi.' });
      }

      let prepared = questions.map(q => {
        const mappedOpts = (Array.isArray(q.options) ? q.options : []).map((text, idx) => ({ origIndex: idx, text }));
        return {
          id: q.id,
          text: q.text,
          ...(q.formula ? { formula: q.formula } : {}),
          ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
          points: q.points,
          options: shuffleOptions ? shuffleArray(mappedOpts) : mappedOpts,
        };
      });

      if (shuffleQuestions) {
        prepared = shuffleArray(prepared);
      }

      const totalPoints = questions.reduce((sum, q) => sum + q.points, 0);
      return res.json({
        ok: true,
        questions: prepared,
        questionCount: questions.length,
        totalPoints,
      });
    } catch (err: any) {
      console.error('Olympiad student questions error:', err?.message || err);
      return res.status(500).json({ ok: false, error: 'Savollarni tayyorlashda server xatoligi yuz berdi.' });
    }
  });

  // Server-side grading & optional review breakdown
  app.post('/api/olympiad/grade', async (req, res) => {
    try {
      const { olympiadId, questionsDriveFileId, encryptedBank, answers, includeReview } = req.body || {};
      const cleanId = String(olympiadId || '').trim();
      const questions = await resolveOlympiadQuestions(cleanId, questionsDriveFileId, encryptedBank);
      if (!questions) {
        return res.status(404).json({ ok: false, error: 'Baholash uchun savollar banki topilmadi.' });
      }

      const safeAnswers: Record<string, number> =
        answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {};

      let score = 0;
      let totalPoints = 0;
      let correctCount = 0;
      let wrongCount = 0;
      let unansweredCount = 0;

      const reviewItems = questions.map(q => {
        totalPoints += q.points;
        const rawSelected = safeAnswers[q.id];
        const selectedIndex =
          rawSelected !== undefined && rawSelected !== null && Number.isInteger(Number(rawSelected))
            ? Number(rawSelected)
            : null;

        let isCorrect = false;
        if (selectedIndex === null || selectedIndex < 0 || selectedIndex >= q.options.length) {
          unansweredCount += 1;
        } else if (selectedIndex === q.correctIndex) {
          isCorrect = true;
          correctCount += 1;
          score += q.points;
        } else {
          wrongCount += 1;
        }

        return {
          questionId: q.id,
          text: q.text,
          ...(q.formula ? { formula: q.formula } : {}),
          options: q.options,
          selectedIndex,
          correctIndex: q.correctIndex,
          isCorrect,
          pointsEarned: isCorrect ? q.points : 0,
          maxPoints: q.points,
          ...(q.explanation ? { explanation: q.explanation } : {}),
        };
      });

      const percentage = totalPoints > 0 ? Math.round((score / totalPoints) * 1000) / 10 : 0;

      return res.json({
        ok: true,
        score,
        totalPoints,
        percentage,
        correctCount,
        wrongCount,
        unansweredCount,
        ...(includeReview ? { reviewItems } : {}),
      });
    } catch (err: any) {
      console.error('Olympiad grading error:', err?.message || err);
      return res.status(500).json({ ok: false, error: 'Natijani hisoblashda server xatoligi yuz berdi.' });
    }
  });

  // Initialize server-side Gemini client if API key is present
  const apiKey = process.env.GEMINI_API_KEY;
  const ai = apiKey
    ? new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      })
    : null;

  // Real, dynamic AI Chat endpoint
  app.post(['/api/ai/chat', '/api/chat'], async (req, res) => {
    const { message, history } = req.body;
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: "Xabar matni kiritilishi shart." });
    }

    const cleanMessage = message.trim();

    if (ai) {
      const contents = sanitizeHistoryForGemini(history, cleanMessage);

      // Model priority 1: gemini-3.5-flash-lite (proven active, ultra fast & accurate)
      if (isModelAvailable('gemini-3.5-flash-lite')) {
        try {
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Timeout 3.5-flash-lite')), 25000)
          );
          const generatePromise = ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents,
            config: {
              systemInstruction: SYSTEM_INSTRUCTION,
              temperature: 0.7,
            },
          });

          const response = await Promise.race([generatePromise, timeoutPromise]);
          if (response?.text && response.text.trim()) {
            return res.json({ reply: response.text.trim() });
          }
        } catch (err: any) {
          tripModelCircuit('gemini-3.5-flash-lite', err);
        }
      }

      // Model priority 2: gemini-flash-lite-latest (high-availability backup)
      if (isModelAvailable('gemini-flash-lite-latest')) {
        try {
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Timeout flash-lite-latest')), 20000)
          );
          const generatePromise = ai.models.generateContent({
            model: 'gemini-flash-lite-latest',
            contents,
            config: {
              systemInstruction: SYSTEM_INSTRUCTION,
              temperature: 0.7,
            },
          });

          const responseLite = await Promise.race([generatePromise, timeoutPromise]);
          if (responseLite?.text && responseLite.text.trim()) {
            return res.json({ reply: responseLite.text.trim() });
          }
        } catch (liteErr: any) {
          tripModelCircuit('gemini-flash-lite-latest', liteErr);
        }
      }

      // Model priority 3: gemini-3.5-flash
      if (isModelAvailable('gemini-3.5-flash')) {
        try {
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Timeout 3.5-flash')), 20000)
          );
          const generatePromise = ai.models.generateContent({
            model: 'gemini-3.5-flash',
            contents,
            config: {
              systemInstruction: SYSTEM_INSTRUCTION,
              temperature: 0.7,
            },
          });

          const responseFlash = await Promise.race([generatePromise, timeoutPromise]);
          if (responseFlash?.text && responseFlash.text.trim()) {
            return res.json({ reply: responseFlash.text.trim() });
          }
        } catch (flashErr: any) {
          tripModelCircuit('gemini-3.5-flash', flashErr);
        }
      }
    }

    // Last-resort fallback only if internet/API is completely severed
    const domainReply = getDomainFallbackResponse(cleanMessage);
    return res.json({ reply: domainReply });
  });

  // Telegram bot password recovery endpoint (strictly Student & Supervisor only)
  app.all('/api/telegram/reset', (req, res) => telegramResetHandler(req, res));

  // Shared cached public feed endpoint (eliminates per-visitor DB reads & heavy blobs)
  app.all('/api/public-feed', (req, res) => publicFeedHandler(req, res));

  // Dynamic SEO endpoints (sitemap.xml, news-sitemap.xml, rss.xml & SSR item pages)
  app.get('/sitemap.xml', (req, res) =>
    publicFeedHandler({ ...req, url: '/api/public-feed?scope=sitemap', query: { scope: 'sitemap' } }, res)
  );
  app.get('/news-sitemap.xml', (req, res) =>
    publicFeedHandler({ ...req, url: '/api/public-feed?scope=news-sitemap', query: { scope: 'news-sitemap' } }, res)
  );
  app.get('/rss.xml', (req, res) =>
    publicFeedHandler({ ...req, url: '/api/public-feed?scope=rss', query: { scope: 'rss' } }, res)
  );
  app.get('/elon/:id', (req, res) => {
    const id = String(req.params.id || '');
    return publicFeedHandler(
      { ...req, url: `/api/public-feed?scope=seo-page&type=announcement&id=${encodeURIComponent(id)}`, query: { scope: 'seo-page', type: 'announcement', id } },
      res
    );
  });
  app.get('/tadbir/:id', (req, res) => {
    const id = String(req.params.id || '');
    return publicFeedHandler(
      { ...req, url: `/api/public-feed?scope=seo-page&type=event&id=${encodeURIComponent(id)}`, query: { scope: 'seo-page', type: 'event', id } },
      res
    );
  });
  app.get('/olimpiada/:id', (req, res) => {
    const id = String(req.params.id || '');
    return publicFeedHandler(
      { ...req, url: `/api/public-feed?scope=seo-page&type=olympiad&id=${encodeURIComponent(id)}`, query: { scope: 'seo-page', type: 'olympiad', id } },
      res
    );
  });

  // On-demand media delivery endpoint (serves PDFs & avatars lazily outside feed JSON)
  app.all('/api/media', (req, res) => mediaHandler(req, res));

  // Server-side authentication & HMAC Bearer session endpoint
  app.all('/api/auth', (req, res) => authHandler(req, res));

  // Neon PostgreSQL database RPC endpoint
  app.all('/api/db', (req, res) => dbHandler(req, res));

  // Health check endpoint
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      time: new Date().toISOString(),
      googleDriveConfigured: Boolean(driveScriptUrl),
      telegramResetConfigured: Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim()),
      databaseConfigured: Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL),
      circuits: {
        'gemini-3.5-flash-lite': isModelAvailable('gemini-3.5-flash-lite'),
        'gemini-flash-lite-latest': isModelAvailable('gemini-flash-lite-latest'),
        'gemini-3.5-flash': isModelAvailable('gemini-3.5-flash'),
      },
    });
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port ${PORT}`);
    if (!process.env.VERCEL && (process.env.TELEGRAM_BOT_TOKEN || '').trim()) {
      startTelegramPolling().catch(() => {});
    }
  });
}

startServer();
