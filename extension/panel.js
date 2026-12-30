// Panel ini hanya menampilkan halaman /panel milik Cak Ed. Tidak ada content script, tidak ada izin WhatsApp,
// tidak pernah membaca/mengisi/mengirim pesan. Server yang dipilih diingat di komputer ini.
const server = document.getElementById('server');
const frame = document.getElementById('app');
const staging = document.getElementById('staging');
const state = document.getElementById('state');
const saved = localStorage.getItem('server');
if (saved && [...server.options].some((option) => option.value === saved)) server.value = saved;
let timer = 0;
const load = () => {
  staging.hidden = !server.value.includes('staging');
  state.hidden = false;
  state.textContent = 'Memuat panel…';
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    state.textContent = 'Panel belum termuat. Periksa koneksi, tekan Muat Ulang, atau Masuk Di Tab dulu lalu Muat Ulang.';
  }, 15000);
  frame.src = server.value + '/panel';
};
frame.addEventListener('load', () => { window.clearTimeout(timer); state.hidden = true; });
server.addEventListener('change', () => { localStorage.setItem('server', server.value); load(); });
document.getElementById('reload').addEventListener('click', load);
// Login Google tidak bisa di dalam bingkai: masuk di tab biasa, lalu tekan Muat Ulang.
document.getElementById('login').addEventListener('click', () => { window.open(server.value + '/panel', '_blank', 'noopener'); });
load();
