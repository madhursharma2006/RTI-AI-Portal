
'use client';

import { createContext, useContext, useEffect, useState } from 'react';

const LanguageContext = createContext(null);

export const languages = [
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'pa', name: 'ਪੰਜਾਬੀ' },
  { code: 'bn', name: 'বাংলা' },
  { code: 'mr', name: 'मराठी' },
  { code: 'gu', name: 'ગુજરાતી' },
  { code: 'ta', name: 'தமிழ்' },
  { code: 'te', name: 'తెలుగు' },
  { code: 'kn', name: 'ಕನ್ನಡ' },
  { code: 'ml', name: 'മലയാളം' },
  { code: 'or', name: 'ଓଡ଼ିଆ' },
];

const translations = {
  en: {
    fileRTI: 'File an RTI',
    trackApplication: 'Track application',
    publicArchive: 'Public archive',
    dashboard: 'Dashboard',
    quickLinks: 'Quick links',
    timelines: 'Timelines',
    footerDescription: 'AI-assisted, human-approved transparency for every citizen. Built around the Right to Information Act, 2005.',
    reply30: 'Reply within 30 days',
    reply48: '48 hours for life & liberty',
    appeal30: 'First appeal within 30 days (Sec 19)',
    fee: 'Fee ₹10, BPL exempt',
  },
  hi: {
    fileRTI: 'आरटीआई दर्ज करें',
    trackApplication: 'आवेदन ट्रैक करें',
    publicArchive: 'सार्वजनिक संग्रह',
    dashboard: 'डैशबोर्ड',
    quickLinks: 'त्वरित लिंक',
    timelines: 'समय-सीमाएँ',
    footerDescription: 'हर नागरिक के लिए AI-सहायता प्राप्त और मानव-अनुमोदित पारदर्शिता। सूचना का अधिकार अधिनियम, 2005 पर आधारित।',
    reply30: '30 दिनों के भीतर जवाब',
    reply48: 'जीवन और स्वतंत्रता के मामलों में 48 घंटे',
    appeal30: '30 दिनों के भीतर पहली अपील (धारा 19)',
    fee: 'शुल्क ₹10, BPL के लिए छूट',
  },
  pa: {
    fileRTI: 'RTI ਦਰਜ ਕਰੋ',
    trackApplication: 'ਅਰਜ਼ੀ ਟ੍ਰੈਕ ਕਰੋ',
    publicArchive: 'ਜਨਤਕ ਆਰਕਾਈਵ',
    dashboard: 'ਡੈਸ਼ਬੋਰਡ',
    quickLinks: 'ਤੁਰੰਤ ਲਿੰਕ',
    timelines: 'ਸਮਾਂ-ਸੀਮਾਵਾਂ',
    footerDescription: 'ਹਰੇਕ ਨਾਗਰਿਕ ਲਈ AI-ਸਹਾਇਤਾ ਪ੍ਰਾਪਤ ਅਤੇ ਮਨੁੱਖ ਦੁਆਰਾ ਮਨਜ਼ੂਰ ਪਾਰਦਰਸ਼ਤਾ। ਸੂਚਨਾ ਦਾ ਅਧਿਕਾਰ ਕਾਨੂੰਨ, 2005 ਦੇ ਅਧੀਨ।',
    reply30: '30 ਦਿਨਾਂ ਦੇ ਅੰਦਰ ਜਵਾਬ',
    reply48: 'ਜੀਵਨ ਅਤੇ ਆਜ਼ਾਦੀ ਦੇ ਮਾਮਲਿਆਂ ਵਿੱਚ 48 ਘੰਟੇ',
    appeal30: '30 ਦਿਨਾਂ ਦੇ ਅੰਦਰ ਪਹਿਲੀ ਅਪੀਲ (ਧਾਰਾ 19)',
    fee: 'ਫੀਸ ₹10, BPL ਲਈ ਛੋਟ',
  },
  bn: {
    fileRTI: 'RTI জমা দিন',
    trackApplication: 'আবেদন ট্র্যাক করুন',
    publicArchive: 'সর্বজনীন আর্কাইভ',
    dashboard: 'ড্যাশবোর্ড',
    quickLinks: 'দ্রুত লিঙ্ক',
    timelines: 'সময়সীমা',
    footerDescription: 'প্রতিটি নাগরিকের জন্য AI-সহায়তাপ্রাপ্ত এবং মানব-অনুমোদিত স্বচ্ছতা। তথ্যের অধিকার আইন, ২০০৫ অনুযায়ী।',
    reply30: '৩০ দিনের মধ্যে উত্তর',
    reply48: 'জীবন ও স্বাধীনতার ক্ষেত্রে ৪৮ ঘণ্টা',
    appeal30: '৩০ দিনের মধ্যে প্রথম আপিল (ধারা ১৯)',
    fee: 'ফি ₹১০, BPL-এর জন্য ছাড়',
  },
  mr: {
    fileRTI: 'RTI दाखल करा',
    trackApplication: 'अर्ज ट्रॅक करा',
    publicArchive: 'सार्वजनिक संग्रह',
    dashboard: 'डॅशबोर्ड',
    quickLinks: 'जलद दुवे',
    timelines: 'कालमर्यादा',
    footerDescription: 'प्रत्येक नागरिकासाठी AI-सहाय्यित आणि मानवी मंजुरी असलेली पारदर्शकता. माहितीचा अधिकार कायदा, २००५ अंतर्गत.',
    reply30: '३० दिवसांत उत्तर',
    reply48: 'जीवन आणि स्वातंत्र्याच्या बाबतीत ४८ तास',
    appeal30: '३० दिवसांत प्रथम अपील (कलम १९)',
    fee: 'शुल्क ₹१०, BPL साठी सूट',
  },
  gu: {
    fileRTI: 'RTI દાખલ કરો',
    trackApplication: 'અરજી ટ્રૅક કરો',
    publicArchive: 'જાહેર આર્કાઇવ',
    dashboard: 'ડેશબોર્ડ',
    quickLinks: 'ઝડપી લિંક્સ',
    timelines: 'સમયમર્યાદા',
    footerDescription: 'દરેક નાગરિક માટે AI-સહાયિત અને માનવ-મંજૂર પારદર્શિતા. માહિતી અધિકાર અધિનિયમ, ૨૦૦૫ હેઠળ.',
    reply30: '૩૦ દિવસમાં જવાબ',
    reply48: 'જીવન અને સ્વતંત્રતાના કિસ્સામાં ૪૮ કલાક',
    appeal30: '૩૦ દિવસમાં પ્રથમ અપીલ (કલમ ૧૯)',
    fee: 'ફી ₹૧૦, BPL માટે મુક્તિ',
  },
  ta: {
    fileRTI: 'RTI சமர்ப்பிக்கவும்',
    trackApplication: 'விண்ணப்பத்தைக் கண்காணிக்கவும்',
    publicArchive: 'பொது காப்பகம்',
    dashboard: 'டாஷ்போர்டு',
    quickLinks: 'விரைவு இணைப்புகள்',
    timelines: 'காலக்கெடுக்கள்',
    footerDescription: 'ஒவ்வொரு குடிமகனுக்கும் AI உதவியுடன், மனித ஒப்புதலுடன் கூடிய வெளிப்படைத்தன்மை. தகவல் அறியும் உரிமைச் சட்டம், 2005 அடிப்படையில்.',
    reply30: '30 நாட்களுக்குள் பதில்',
    reply48: 'உயிர் மற்றும் சுதந்திரம் தொடர்பான விஷயங்களில் 48 மணி நேரம்',
    appeal30: '30 நாட்களுக்குள் முதல் மேல்முறையீடு (பிரிவு 19)',
    fee: 'கட்டணம் ₹10, BPL விலக்கு',
  },
  te: {
    fileRTI: 'RTI దాఖలు చేయండి',
    trackApplication: 'దరఖాస్తును ట్రాక్ చేయండి',
    publicArchive: 'పబ్లిక్ ఆర్కైవ్',
    dashboard: 'డాష్‌బోర్డ్',
    quickLinks: 'త్వరిత లింకులు',
    timelines: 'గడువులు',
    footerDescription: 'ప్రతి పౌరుడికి AI సహాయంతో, మానవ ఆమోదంతో కూడిన పారదర్శకత. సమాచార హక్కు చట్టం, 2005 ఆధారంగా.',
    reply30: '30 రోజుల్లో సమాధానం',
    reply48: 'జీవితం మరియు స్వేచ్ఛకు సంబంధించిన విషయాల్లో 48 గంటలు',
    appeal30: '30 రోజుల్లో మొదటి అప్పీల్ (సెక్షన్ 19)',
    fee: 'రుసుము ₹10, BPL మినహాయింపు',
  },
  kn: {
    fileRTI: 'RTI ಸಲ್ಲಿಸಿ',
    trackApplication: 'ಅರ್ಜಿಯನ್ನು ಟ್ರ್ಯಾಕ್ ಮಾಡಿ',
    publicArchive: 'ಸಾರ್ವಜನಿಕ ಆರ್ಕೈವ್',
    dashboard: 'ಡ್ಯಾಶ್‌ಬೋರ್ಡ್',
    quickLinks: 'ತ್ವರಿತ ಲಿಂಕ್‌ಗಳು',
    timelines: 'ಕಾಲಮಿತಿಗಳು',
    footerDescription: 'ಪ್ರತಿಯೊಬ್ಬ ನಾಗರಿಕನಿಗೆ AI ಸಹಾಯದೊಂದಿಗೆ ಮತ್ತು ಮಾನವ ಅನುಮೋದನೆಯೊಂದಿಗೆ ಪಾರದರ್ಶಕತೆ. ಮಾಹಿತಿ ಹಕ್ಕು ಕಾಯಿದೆ, 2005 ಆಧಾರಿತ.',
    reply30: '30 ದಿನಗಳಲ್ಲಿ ಉತ್ತರ',
    reply48: 'ಜೀವನ ಮತ್ತು ಸ್ವಾತಂತ್ರ್ಯಕ್ಕೆ ಸಂಬಂಧಿಸಿದ ವಿಷಯಗಳಲ್ಲಿ 48 ಗಂಟೆಗಳು',
    appeal30: '30 ದಿನಗಳಲ್ಲಿ ಮೊದಲ ಮೇಲ್ಮನವಿ (ವಿಭಾಗ 19)',
    fee: 'ಶುಲ್ಕ ₹10, BPL ವಿನಾಯಿತಿ',
  },
  ml: {
    fileRTI: 'RTI സമർപ്പിക്കുക',
    trackApplication: 'അപേക്ഷ ട്രാക്ക് ചെയ്യുക',
    publicArchive: 'പൊതു ശേഖരം',
    dashboard: 'ഡാഷ്ബോർഡ്',
    quickLinks: 'ദ്രുത ലിങ്കുകൾ',
    timelines: 'സമയപരിധികൾ',
    footerDescription: 'ഓരോ പൗരനും AI സഹായത്തോടെയും മനുഷ്യന്റെ അംഗീകാരത്തോടെയും സുതാര്യത. വിവരാവകാശ നിയമം, 2005 അടിസ്ഥാനമാക്കി.',
    reply30: '30 ദിവസത്തിനുള്ളിൽ മറുപടി',
    reply48: 'ജീവനും സ്വാതന്ത്ര്യവും സംബന്ധിച്ച കാര്യങ്ങളിൽ 48 മണിക്കൂർ',
    appeal30: '30 ദിവസത്തിനുള്ളിൽ ആദ്യ അപ്പീൽ (വകുപ്പ് 19)',
    fee: 'ഫീസ് ₹10, BPL ഇളവ്',
  },
  or: {
    fileRTI: 'RTI ଦାଖଲ କରନ୍ତୁ',
    trackApplication: 'ଆବେଦନ ଟ୍ରାକ୍ କରନ୍ତୁ',
    publicArchive: 'ସାର୍ବଜନୀନ ଆର୍କାଇଭ୍',
    dashboard: 'ଡ୍ୟାସବୋର୍ଡ',
    quickLinks: 'ଦ୍ରୁତ ଲିଙ୍କ୍',
    timelines: 'ସମୟସୀମା',
    footerDescription: 'ପ୍ରତ୍ୟେକ ନାଗରିକଙ୍କ ପାଇଁ AI-ସହାୟତାପ୍ରାପ୍ତ ଏବଂ ମାନବ-ଅନୁମୋଦିତ ସ୍ୱଚ୍ଛତା। ସୂଚନା ଅଧିକାର ଆଇନ, ୨୦୦୫ ଆଧାରିତ।',
    reply30: '୩୦ ଦିନ ମଧ୍ୟରେ ଉତ୍ତର',
    reply48: 'ଜୀବନ ଏବଂ ସ୍ୱାଧୀନତା ସମ୍ବନ୍ଧୀୟ ମାମଲାରେ ୪୮ ଘଣ୍ଟା',
    appeal30: '୩୦ ଦିନ ମଧ୍ୟରେ ପ୍ରଥମ ଅପିଲ୍ (ଧାରା ୧୯)',
    fee: 'ଶୁଳ୍କ ₹୧୦, BPL ଛାଡ଼',
  },
};

export function LanguageProvider({ children }) {
  const [language, setLanguage] = useState('en');

  useEffect(() => {
    const savedLanguage = localStorage.getItem('rti-language');

    if (savedLanguage && translations[savedLanguage]) {
      setLanguage(savedLanguage);
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('rti-language', language);
    document.documentElement.lang = language;
  }, [language]);

  const t = (key) => translations[language]?.[key] || translations.en[key] || key;

  return (
    <LanguageContext.Provider value={{ language, setLanguage, languages, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);

  if (!context) {
    throw new Error('useLanguage must be used inside LanguageProvider');
  }

  return context;
}
