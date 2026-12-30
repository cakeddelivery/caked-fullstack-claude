// Ikon ekstensi membuka panel samping. Tidak ada hal lain yang dikerjakan di latar belakang.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
  // Chrome lama tanpa Side Panel API: ikon tidak membuka apa pun, panel web tetap bisa dibuka di tab.
});
