/**
 * Standing practice safety note.
 * DRAFT COPY — Sarvesh must approve before launch.
 * One shared source for the member player and the public landing page.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLPracticeSafetyNote = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var URGENT_HELP = {
    en: "If you need urgent help, contact your local emergency services or someone you trust.",
    hi: "यदि आपको तत्काल सहायता चाहिए, तो स्थानीय आपातकालीन सेवाओं या किसी विश्वसनीय व्यक्ति से संपर्क करें।"
  };

  var SAFETY_NOTE = {
    en:
      "This practice is a guided wellbeing exercise. It is not medical care, mental health treatment, or a diagnosis. Use it only if it feels suitable for you. Stop if you feel pain, dizziness, distress, or discomfort. Do not practise while driving or operating machinery. If you are pregnant, injured, recovering from surgery, or living with a health condition, ask a qualified professional before you begin. " +
      URGENT_HELP.en,
    hi:
      "यह अभ्यास एक निर्देशित स्वास्थ्य अभ्यास है। यह चिकित्सा देखभाल, मानसिक स्वास्थ्य उपचार या निदान नहीं है। इसका उपयोग तभी करें जब यह आपके लिए उपयुक्त लगे। यदि आपको दर्द, चक्कर, तनाव या असुविधा महसूस हो तो रुक जाएँ। वाहन चलाते या मशीन चलाते समय अभ्यास न करें। यदि आप गर्भवती हैं, चोटिल हैं, शल्य चिकित्सा से उबर रहे हैं, या किसी स्वास्थ्य स्थिति के साथ जी रहे हैं, तो शुरू करने से पहले किसी योग्य पेशेवर से पूछें। " +
      URGENT_HELP.hi
  };

  function noteFor(lang) {
    return String(lang || "")
      .trim()
      .toLowerCase()
      .indexOf("hi") === 0
      ? SAFETY_NOTE.hi
      : SAFETY_NOTE.en;
  }

  function urgentHelpFor(lang) {
    return String(lang || "")
      .trim()
      .toLowerCase()
      .indexOf("hi") === 0
      ? URGENT_HELP.hi
      : URGENT_HELP.en;
  }

  return {
    SAFETY_NOTE: SAFETY_NOTE,
    URGENT_HELP: URGENT_HELP,
    noteFor: noteFor,
    urgentHelpFor: urgentHelpFor
  };
});
