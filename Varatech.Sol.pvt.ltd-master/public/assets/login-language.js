const loginCopy = {
  en: {
    userHint: 'User ID or full engineer name', passwordHint: 'Enter your password',
    show: 'Show', hide: 'Hide', showLabel: 'Show password', hideLabel: 'Hide password',
    choose: 'Choose Admin or Engineer.', missingId: 'Enter your user ID or engineer name.',
    missingPassword: 'Enter your password.', invalid: 'Invalid User ID, password, or role.',
    tooLong: 'Password exceeds 72 bytes.', failed: 'Login failed. Please try again.',
    offline: 'Unable to connect. Please try again.',
    registered: 'Account created. Your employee code is {code}. Sign in to continue.'
  },
  hi: {
    language: 'भाषा', portal: 'प्रबंधन पोर्टल',
    summary: 'प्रोजेक्ट की योजना, दैनिक रिपोर्ट और खर्च एक ही जगह पर।',
    welcome: 'फिर से स्वागत है', instructions: 'अपनी भूमिका चुनें और लॉगिन विवरण दर्ज करें।',
    role: 'भूमिका चुनें', admin: 'एडमिन', engineer: 'इंजीनियर',
    help: 'अपना पूरा नाम या यूज़र आईडी दर्ज करें। अगर किसी और का नाम भी आपके जैसा है, तो यूज़र आईडी इस्तेमाल करें।',
    id: 'यूज़र आईडी या इंजीनियर का नाम', userHint: 'यूज़र आईडी या पूरा नाम',
    password: 'पासवर्ड', passwordHint: 'पासवर्ड दर्ज करें',
    show: 'दिखाएँ', hide: 'छिपाएँ', showLabel: 'पासवर्ड दिखाएँ', hideLabel: 'पासवर्ड छिपाएँ',
    signin: 'लॉग इन करें', newUser: 'नए इंजीनियर हैं?', signup: 'खाता बनाएँ',
    choose: 'एडमिन या इंजीनियर चुनें।', missingId: 'यूज़र आईडी या इंजीनियर का नाम दर्ज करें।',
    missingPassword: 'पासवर्ड दर्ज करें।', invalid: 'यूज़र आईडी, पासवर्ड या भूमिका गलत है।',
    tooLong: 'पासवर्ड 72 बाइट से लंबा है।', failed: 'लॉगिन नहीं हुआ। फिर से कोशिश करें।',
    offline: 'सर्वर से संपर्क नहीं हुआ। फिर से कोशिश करें।',
    registered: 'खाता बन गया है। आपका कर्मचारी कोड {code} है। आगे बढ़ने के लिए लॉग इन करें।'
  },
  gu: {
    language: 'ભાષા', portal: 'મેનેજમેન્ટ પોર્ટલ',
    summary: 'પ્રોજેક્ટનું આયોજન, દૈનિક અહેવાલો અને ખર્ચ એક જ જગ્યાએ.',
    welcome: 'ફરી સ્વાગત છે', instructions: 'તમારી ભૂમિકા પસંદ કરો અને લૉગિનની વિગતો દાખલ કરો.',
    role: 'ભૂમિકા પસંદ કરો', admin: 'એડમિન', engineer: 'ઇજનેર',
    help: 'તમારું પૂરું નામ અથવા યુઝર આઈડી દાખલ કરો. જો અન્ય કોઈનું નામ પણ તમારા જેવું હોય તો યુઝર આઈડી વાપરો.',
    id: 'યુઝર આઈડી અથવા ઇજનેરનું નામ', userHint: 'યુઝર આઈડી અથવા પૂરું નામ',
    password: 'પાસવર્ડ', passwordHint: 'પાસવર્ડ દાખલ કરો',
    show: 'બતાવો', hide: 'છુપાવો', showLabel: 'પાસવર્ડ બતાવો', hideLabel: 'પાસવર્ડ છુપાવો',
    signin: 'લૉગિન કરો', newUser: 'નવા ઇજનેર છો?', signup: 'ખાતું બનાવો',
    choose: 'એડમિન અથવા ઇજનેર પસંદ કરો.', missingId: 'યુઝર આઈડી અથવા ઇજનેરનું નામ દાખલ કરો.',
    missingPassword: 'પાસવર્ડ દાખલ કરો.', invalid: 'યુઝર આઈડી, પાસવર્ડ અથવા ભૂમિકા ખોટી છે.',
    tooLong: 'પાસવર્ડ 72 બાઇટ કરતાં લાંબો છે.', failed: 'લૉગિન થઈ શક્યું નથી. ફરી પ્રયાસ કરો.',
    offline: 'સર્વર સાથે જોડાણ થઈ શક્યું નથી. ફરી પ્રયાસ કરો.',
    registered: 'ખાતું બની ગયું છે. તમારો કર્મચારી કોડ {code} છે. આગળ વધવા માટે લૉગિન કરો.'
  }
};

const language = document.querySelector('#language');
const labels = document.querySelectorAll('[data-text]');
for (const el of labels) loginCopy.en[el.dataset.text] = el.textContent;
try {
  const saved = localStorage.getItem('vt-language');
  if (Object.hasOwn(loginCopy, saved)) language.value = saved;
} catch { /* Use English when browser storage is disabled. */ }

function loginText(key) {
  return loginCopy[language.value][key];
}

function updatePasswordLabel() {
  const button = document.querySelector('#toggle-pwd');
  const action = document.querySelector('#password').type === 'password' ? 'show' : 'hide';
  button.textContent = loginText(action);
  button.setAttribute('aria-label', loginText(action + 'Label'));
}

function translateLogin() {
  document.documentElement.lang = language.value;
  document.title = loginText('signin') + ' · Vrata Tech Solutions';
  for (const el of labels) el.textContent = loginText(el.dataset.text);
  document.querySelector('#userid').placeholder = loginText('userHint');
  document.querySelector('#password').placeholder = loginText('passwordHint');
  updatePasswordLabel();
  const error = document.querySelector('#login-msg');
  if (error.dataset.key) error.textContent = loginText(error.dataset.key);
  const notice = document.querySelector('.registered');
  if (notice) notice.textContent = loginText('registered').replace('{code}', notice.dataset.code);
}

language.onchange = () => {
  translateLogin();
  try { localStorage.setItem('vt-language', language.value); } catch { /* Session only. */ }
};
translateLogin();