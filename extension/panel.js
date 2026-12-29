// Panel ini hanya menampilkan halaman /panel milik Cak Ed. Server yang dipilih diingat di komputer ini.
const server = document.getElementById('server');
const frame = document.getElementById('app');
const saved = localStorage.getItem('server');
if (saved && [...server.options].some((option) => option.value === saved)) server.value = saved;
const load = () => { frame.src = server.value + '/panel'; };
server.addEventListener('change', () => { localStorage.setItem('server', server.value); load(); });
document.getElementById('reload').addEventListener('click', load);
// Login Google tidak bisa di dalam bingkai: masuk di tab biasa, lalu tekan Muat Ulang.
document.getElementById('login').addEventListener('click', () => { window.open(server.value + '/panel', '_blank', 'noopener'); });
load();
