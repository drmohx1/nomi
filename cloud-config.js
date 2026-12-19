// cloud-config.js — HIS OWN Firebase project (Spark, no billing).
// Public by design: a web app config is not a secret; the rules are what keep
// his nights private to his account.
export default {
  apiKey: 'AIzaSyDtYFuqHnVZUyJuNV1ojDPfLekKvF0bOPg',
  authDomain: 'nomi-518204.firebaseapp.com',
  projectId: 'nomi-518204',
  storageBucket: 'nomi-518204.firebasestorage.app',
  messagingSenderId: '461754799458',
  appId: '1:461754799458:web:51708e7e3da0484809883b',
  // Web Push certificate (public half only). Generated in the Firebase console;
  // the private half never leaves Google.
  vapidKey: 'BDXWz71uPyMEjue504NvWDiMlBB2RzUjZ4e1XLm09TcMQ4gAfwOZ84E6GOZGaYvPCSSdOcZXHyklGqdGlhXUFik',
};
