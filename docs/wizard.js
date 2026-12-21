/* ✦ ShareNOUVA — assistente de lançamento. Gera tudo no navegador. */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ------------------------------------------------------------- estado */
const DEFAULTS = {
  target: 'compose', access: 'lan', port: '8080', domain: '', email: '',
  filesPath: '', dataPath: '', uid: '1000:1000',
  adminUser: 'admin', pwMode: 'generate', adminPw: '',
  instanceName: 'ShareNOUVA', tz: 'Europe/Lisbon', maxUploadMB: '4096', lockoutThreshold: '5', lockoutMinutes: '15',
  sessionHours: '12', minPw: '10', require2fa: true, publicShares: true,
  imageMode: 'registry', image: 'ghcr.io/diogocarril16/sharenouva:latest',
  sourceMode: 'git', sourceUrl: 'https://github.com/diogocarril16/sharenouva.git', openFirewall: true,
  namespace: 'sharenouva', storageClass: '', dataSize: '1Gi', filesSize: '100Gi', ingressClass: 'nginx', clusterIssuer: 'letsencrypt',
};
let s = { ...DEFAULTS, ...safeLoad() };
let genPw = randomPw();
let activeTab = null;
function safeLoad() {
  try { const v = JSON.parse(localStorage.getItem('sn-deploy-v2') || '{}'); delete v.adminPw; return v; } catch { return {}; }
}
function save() { const { adminPw, ...rest } = s; localStorage.setItem('sn-deploy-v2', JSON.stringify(rest)); }
function randomPw(len = 20) {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!';
  const b = crypto.getRandomValues(new Uint8Array(len));
  return [...b].map((x) => a[x % a.length]).join('');
}

/* ------------------------------------------------------------ formulário */
const TARGETS = [
  ['compose', '🐳', 'Docker Compose', 'O mais fácil. Um ficheiro e está a andar.'],
  ['docker', '📦', 'Docker', 'Comandos docker run, sem Compose.'],
  ['podman', '🦭', 'Podman', 'Quadlets systemd, sem daemon.'],
  ['vm', '🖥️', 'VM / LXC Linux', 'Debian, Ubuntu, Rocky, Proxmox LXC… com systemd.'],
  ['k8s', '☸️', 'Kubernetes', 'k3s, k8s, MicroK8s, com Ingress opcional.'],
];
const CONTAINERS = 'compose docker podman';

$('#form').innerHTML = `
<section class="card">
  <h2><span class="n">1</span>Onde vai viver?</h2>
  <p>Escolhe a plataforma do servidor.</p>
  <div class="targets">${TARGETS.map(([v, i, t, d]) => `
    <label class="target"><input type="radio" name="target" value="${v}"><span class="ico">${i}</span><b>${t}</b><small>${d}</small></label>`).join('')}
  </div>
</section>

<section class="card">
  <h2><span class="n">2</span>Como se chega lá?</h2>
  <p>Acesso só na rede local, ou HTTPS com certificado automático.</p>
  <div class="seg">
    <label><input type="radio" name="access" value="lan">Rede local (HTTP)</label>
    <label><input type="radio" name="access" value="domain">HTTPS com domínio</label>
    <label><input type="radio" name="access" value="internal">HTTPS na rede local</label>
    <label><input type="radio" name="access" value="proxy">Já tenho proxy</label>
  </div>
  <div class="note warn" data-access="lan">⚠ Em HTTP as palavras-passe viajam sem cifra na rede. Serve para uma rede de casa de confiança. Para tudo o resto, usa HTTPS.</div>
  <div class="note" data-access="domain">✦ Usa o <b>Caddy</b> para obter e renovar sozinho um certificado Let's Encrypt. O domínio tem de apontar para este servidor e as portas 80 e 443 têm de estar abertas.</div>
  <div class="note" data-access="internal">✦ O <b>Caddy</b> cria uma autoridade de certificados interna. Os navegadores avisam até instalares o certificado raiz, mas o tráfego fica cifrado.</div>
  <div class="note" data-access="proxy">✦ O ShareNOUVA fica só em 127.0.0.1 e confia nos cabeçalhos X-Forwarded do teu proxy (nginx, Traefik, NPM…). Incluo um exemplo de nginx.</div>
  <div class="grid2">
    <label class="field" data-access="domain internal proxy"><span>Domínio / endereço</span><input class="input" name="domain" placeholder="ficheiros.exemplo.pt"><small data-err="domain"></small></label>
    <label class="field" data-access="domain"><span>Email para o Let's Encrypt (opcional)</span><input class="input" name="email" placeholder="eu@exemplo.pt"><small data-err="email"></small></label>
    <label class="field" data-show="compose docker podman vm" data-access="lan proxy"><span>Porta</span><input class="input" name="port" inputmode="numeric"><small data-err="port"></small></label>
  </div>
</section>

<section class="card">
  <h2><span class="n">3</span>Onde ficam os ficheiros?</h2>
  <p data-show="${CONTAINERS}">Deixa em branco para usar volumes geridos pelo motor de containers, ou indica pastas do servidor.</p>
  <p data-show="vm">Pastas no servidor. O código vai para <code>/opt/sharenouva</code>.</p>
  <p data-show="k8s">Volumes persistentes (PVC) do cluster.</p>
  <div class="grid2" data-show="${CONTAINERS} vm">
    <label class="field"><span>Pasta partilhada</span><input class="input" name="filesPath" placeholder="(volume) ex.: /mnt/partilha"><small data-err="filesPath"></small></label>
    <label class="field"><span>Pasta de dados (BD, chaves)</span><input class="input" name="dataPath" placeholder="(volume) ex.: /srv/sharenouva/data"><small data-err="dataPath"></small></label>
    <label class="field" data-show="${CONTAINERS}"><span>Dono das pastas (UID:GID)</span><input class="input" name="uid"><small data-err="uid">Só é usado se indicares pastas do servidor</small></label>
  </div>
  <div class="grid2" data-show="k8s">
    <label class="field"><span>Namespace</span><input class="input" name="namespace"><small data-err="namespace"></small></label>
    <label class="field"><span>StorageClass</span><input class="input" name="storageClass" placeholder="(predefinida do cluster)"><small data-err="storageClass"></small></label>
    <label class="field"><span>Tamanho dos ficheiros</span><input class="input" name="filesSize"><small data-err="filesSize"></small></label>
    <label class="field"><span>Tamanho dos dados</span><input class="input" name="dataSize"><small data-err="dataSize"></small></label>
  </div>
</section>

<section class="card">
  <h2><span class="n">4</span>O comandante</h2>
  <p>A primeira conta de administrador.</p>
  <label class="field"><span>Nome de utilizador</span><input class="input" name="adminUser"><small data-err="adminUser"></small></label>
  <div class="seg">
    <label><input type="radio" name="pwMode" value="generate">Gerar agora</label>
    <label><input type="radio" name="pwMode" value="manual">Escolho eu</label>
    <label><input type="radio" name="pwMode" value="boot">Gerada no arranque (ver logs)</label>
  </div>
  <div class="field" data-pw="generate"><span>Palavra-passe gerada</span>
    <div class="input-row"><input class="input" id="genpw" readonly><button class="btn" type="button" id="regen">↻</button><button class="btn" type="button" id="copypw">Copiar</button></div>
    <small>Fica no ficheiro de configuração. Guarda-a e apaga-a do ficheiro depois do primeiro arranque.</small></div>
  <label class="field" data-pw="manual"><span>Palavra-passe</span><input class="input" name="adminPw" type="password" autocomplete="new-password"><small data-err="adminPw"></small></label>
  <div class="note" data-pw="boot">✦ É a opção mais segura: nenhum segredo fica em ficheiros de configuração. A palavra-passe aparece uma vez nos logs e tens de a trocar no primeiro login.</div>
</section>

<section class="card">
  <h2><span class="n">5</span>Escudos e políticas</h2>
  <p>Valores iniciais. Depois podes mudar tudo no painel <b>Definições</b>.</p>
  <div class="grid2">
    <label class="field"><span>Nome da instância</span><input class="input" name="instanceName"><small data-err="instanceName"></small></label>
    <label class="field"><span>Fuso horário</span><input class="input" name="tz"><small data-err="tz"></small></label>
    <label class="field"><span>Upload máximo (MB)</span><input class="input" name="maxUploadMB" inputmode="numeric"><small data-err="maxUploadMB"></small></label>
    <label class="field"><span>Palavra-passe mínima (caracteres)</span><input class="input" name="minPw" inputmode="numeric"><small data-err="minPw"></small></label>
    <label class="field"><span>Falhas até trancar a conta</span><input class="input" name="lockoutThreshold" inputmode="numeric"><small data-err="lockoutThreshold"></small></label>
    <label class="field"><span>Minutos trancada</span><input class="input" name="lockoutMinutes" inputmode="numeric"><small data-err="lockoutMinutes"></small></label>
    <label class="field"><span>Duração da sessão (horas)</span><input class="input" name="sessionHours" inputmode="numeric"><small data-err="sessionHours"></small></label>
  </div>
  <label class="switch"><span><b>2FA obrigatória para administradores</b><small>O admin configura-a logo no primeiro login</small></span><input type="checkbox" name="require2fa"><span class="track"></span></label>
  <label class="switch"><span><b>Permitir links públicos</b><small>Partilhas com link, palavra-passe e prazo</small></span><input type="checkbox" name="publicShares"><span class="track"></span></label>
</section>

<section class="card">
  <h2><span class="n">6</span>De onde vem o código?</h2>
  <div data-show="${CONTAINERS} k8s">
    <div class="seg">
      <label><input type="radio" name="imageMode" value="build">Construir a partir do código</label>
      <label><input type="radio" name="imageMode" value="registry">Imagem num registo</label>
    </div>
    <label class="field"><span>Imagem</span><input class="input" name="image"><small data-err="image"></small></label>
    <div class="note" data-img="build" data-show="k8s">✦ No Kubernetes a imagem tem de estar num registo (ex.: <code>ghcr.io/tu/sharenouva:1.0.0</code>) ou ser importada para os nós (k3s: <code>k3s ctr images import</code>).</div>
  </div>
  <div data-show="vm">
    <div class="seg">
      <label><input type="radio" name="sourceMode" value="local">Pasta copiada para o servidor</label>
      <label><input type="radio" name="sourceMode" value="git">Repositório git</label>
      <label><input type="radio" name="sourceMode" value="tarball">Arquivo .tar.gz</label>
    </div>
    <label class="field" data-src="git tarball"><span>URL</span><input class="input" name="sourceUrl" placeholder="https://github.com/tu/sharenouva.git"><small data-err="sourceUrl"></small></label>
    <label class="switch"><span><b>Abrir a firewall</b><small>ufw ou firewalld, se estiverem ativos</small></span><input type="checkbox" name="openFirewall"><span class="track"></span></label>
  </div>
  <div class="grid2" data-show="k8s" data-access="domain internal">
    <label class="field"><span>IngressClass</span><input class="input" name="ingressClass"><small data-err="ingressClass"></small></label>
    <label class="field" data-access="domain"><span>ClusterIssuer (cert-manager)</span><input class="input" name="clusterIssuer"><small data-err="clusterIssuer"></small></label>
  </div>
</section>`;

const form = $('#form');
function writeForm() {
  for (const el of form.elements) {
    if (!el.name || !(el.name in s)) continue;
    if (el.type === 'radio') el.checked = s[el.name] === el.value;
    else if (el.type === 'checkbox') el.checked = !!s[el.name];
    else el.value = s[el.name];
  }
  $('#genpw').value = genPw;
}
function readForm() {
  for (const el of form.elements) {
    if (!el.name || !(el.name in s)) continue;
    if (el.type === 'radio') { if (el.checked) s[el.name] = el.value; }
    else if (el.type === 'checkbox') s[el.name] = el.checked;
    else s[el.name] = el.value.trim();
  }
}
form.addEventListener('input', update);
form.addEventListener('change', update);
$('#regen').addEventListener('click', () => { genPw = randomPw(); $('#genpw').value = genPw; update(); });
$('#copypw').addEventListener('click', () => copy(genPw));

function syncVisibility() {
  for (const el of $$('[data-show],[data-access],[data-pw],[data-img],[data-src]')) {
    const ok = (!el.dataset.show || el.dataset.show.split(' ').includes(s.target)) &&
      (!el.dataset.access || el.dataset.access.split(' ').includes(s.access)) &&
      (!el.dataset.pw || el.dataset.pw.split(' ').includes(s.pwMode)) &&
      (!el.dataset.img || el.dataset.img.split(' ').includes(s.imageMode)) &&
      (!el.dataset.src || el.dataset.src.split(' ').includes(s.sourceMode));
    el.classList.toggle('hidden', !ok);
  }
}

/* -------------------------------------------------------------- validação */
const SAFE_TXT = /^[^'"`$\\\n]*$/;
function validate() {
  const e = {};
  const int = (k, min, max) => { const n = Number(s[k]); if (!Number.isInteger(n) || n < min || n > max) e[k] = `Entre ${min} e ${max}`; };
  const https = s.access === 'domain' || s.access === 'internal';
  if (s.access !== 'lan' && !(s.target === 'k8s' && s.access === 'proxy')) {
    if (!s.domain) e.domain = 'Obrigatório';
    else if (!/^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(s.domain) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(s.domain)) e.domain = 'Domínio ou IP inválido';
    else if (s.access === 'domain' && !s.domain.includes('.')) e.domain = 'O Let\'s Encrypt precisa de um domínio público';
  }
  if (s.email && !/^[^\s@'"`$\\]+@[^\s@'"`$\\]+\.[^\s@'"`$\\]+$/.test(s.email)) e.email = 'Email inválido';
  if (!https) int('port', 1, 65535);
  for (const k of ['filesPath', 'dataPath']) if (s[k] && !/^\/[A-Za-z0-9._\/ -]*$/.test(s[k])) e[k] = 'Caminho absoluto Linux, sem aspas nem $';
  if (!/^\d+(:\d+)?$/.test(s.uid)) e.uid = 'Formato UID ou UID:GID';
  if (!/^[a-zA-Z0-9._-]{2,32}$/.test(s.adminUser)) e.adminUser = '2–32 caracteres: letras, números, . _ -';
  int('minPw', 6, 64);
  if (s.pwMode === 'manual') {
    if (s.adminPw.length < Math.max(6, Number(s.minPw) || 10)) e.adminPw = `Pelo menos ${s.minPw} caracteres`;
    else if (!SAFE_TXT.test(s.adminPw) || /\s/.test(s.adminPw)) e.adminPw = "Sem espaços, aspas, $, ` ou \\ (para não partir os ficheiros de configuração)";
  }
  if (!s.instanceName || s.instanceName.length > 40 || !SAFE_TXT.test(s.instanceName)) e.instanceName = '1–40 caracteres, sem aspas nem $';
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(s.tz)) e.tz = 'Ex.: Europe/Lisbon';
  int('maxUploadMB', 1, 1048576); int('lockoutThreshold', 2, 50); int('lockoutMinutes', 1, 1440); int('sessionHours', 1, 720);
  if (!/^[a-z0-9][a-z0-9._\/:@-]*$/i.test(s.image)) e.image = 'Nome de imagem inválido';
  if (s.target === 'vm' && s.sourceMode !== 'local' && !/^https:\/\/[^\s'"`$\\]+$/.test(s.sourceUrl)) e.sourceUrl = 'URL https:// obrigatório';
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(s.namespace)) e.namespace = 'Nome DNS (minúsculas, números, -)';
  if (s.storageClass && !/^[a-z0-9.-]+$/.test(s.storageClass)) e.storageClass = 'Inválido';
  for (const k of ['dataSize', 'filesSize']) if (!/^\d+(Mi|Gi|Ti)$/.test(s[k])) e[k] = 'Ex.: 10Gi';
  if (!/^[a-z0-9.-]+$/i.test(s.ingressClass)) e.ingressClass = 'Inválido';
  if (s.clusterIssuer && !/^[a-z0-9.-]+$/i.test(s.clusterIssuer)) e.clusterIssuer = 'Inválido';
  for (const el of $$('[data-err]')) {
    const k = el.dataset.err;
    if (!el.dataset.hint) el.dataset.hint = el.textContent;
    el.textContent = e[k] || el.dataset.hint;
    el.classList.toggle('err', !!e[k]);
    form.elements[k]?.classList?.toggle('bad', !!e[k]);
  }
  return e;
}

/* ------------------------------------------------------------- utilitários */
const DATE = () => new Date().toISOString().slice(0, 10);
const HEAD = (c = '#') => `${c} ✦ ShareNOUVA — gerado pelo assistente de lançamento em ${DATE()}\n`;
const isHttps = () => s.access === 'domain' || s.access === 'internal';
const adminPw = () => (s.pwMode === 'generate' ? genPw : s.pwMode === 'manual' ? s.adminPw : '');
const yq = (v) => JSON.stringify(String(v));
const imageRef = () => (s.target === 'podman' && s.imageMode === 'build' && !s.image.includes('/') ? `localhost/${s.image}` : s.image);
const url = () => (isHttps() ? `https://${s.domain}` : s.access === 'proxy' ? `https://${s.domain || 'o-teu-proxy'}` : `http://<ip-do-servidor>:${s.port}`);

function envMap(extra = {}) {
  const m = {
    SN_INSTANCE_NAME: s.instanceName,
    TZ: s.tz,
    SN_ADMIN_USER: s.adminUser,
  };
  if (adminPw()) m.SN_ADMIN_PASSWORD = adminPw();
  Object.assign(m, {
    SN_MAX_UPLOAD_MB: s.maxUploadMB,
    SN_MIN_PASSWORD_LENGTH: s.minPw,
    SN_LOCKOUT_THRESHOLD: s.lockoutThreshold,
    SN_LOCKOUT_MINUTES: s.lockoutMinutes,
    SN_SESSION_HOURS: s.sessionHours,
    SN_REQUIRE_2FA_ADMINS: String(s.require2fa),
    SN_ALLOW_PUBLIC_SHARES: String(s.publicShares),
  }, extra);
  if (s.access !== 'lan') m.SN_TRUST_PROXY = '1';
  return m;
}
const ENV_COMMENT = (c = '#') => `${c} Os valores SN_* são só os iniciais: depois podes mudá-los no painel Definições.\n` +
  (adminPw() ? `${c} ⚠ Depois do primeiro arranque, apaga a linha SN_ADMIN_PASSWORD deste ficheiro.\n` : '');
function envLines(m, quote) {
  return Object.entries(m).map(([k, v]) => quote === 'single' ? `${k}='${v}'` : quote === 'double' ? `${k}="${v}"` : `${k}=${v}`).join('\n') + '\n';
}

function caddyfile(upstream) {
  const global = s.access === 'domain' && s.email ? `{\n\temail ${s.email}\n}\n\n` : '';
  return `${HEAD()}${global}${s.domain} {\n${s.access === 'internal' ? '\ttls internal\n' : ''}\tencode zstd gzip\n\treverse_proxy ${upstream}\n\theader -Server\n}\n`;
}

function nginxConf(upstream) {
  return `${HEAD()}# Exemplo para nginx à frente do ShareNOUVA. Ajusta os certificados ao teu caso.
server {
    listen 443 ssl;
    http2 on;
    server_name ${s.domain || 'ficheiros.exemplo.pt'};

    # ssl_certificate     /etc/ssl/certs/ficheiros.pem;
    # ssl_certificate_key /etc/ssl/private/ficheiros.key;

    client_max_body_size 0;          # o limite de upload fica nas Definições do ShareNOUVA
    proxy_request_buffering off;     # uploads em streaming, sem encher o disco do proxy
    proxy_buffering off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;

    location / {
        proxy_pass http://${upstream};
        proxy_set_header Host $host;
        # Usa o IP real do cliente e não acrescenta o que ele envia (evita IPs falsificados nos bloqueios)
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`;
}

/* ===================================================== Docker Compose */
function genCompose() {
  const files = {};
  const https = isHttps();
  const bind = !!(s.filesPath || s.dataPath);
  const vData = s.dataPath || 'sn-data';
  const vFiles = s.filesPath || 'sn-files';
  const ports = https ? '' : `    ports:\n      - "${s.access === 'proxy' ? '127.0.0.1:' : ''}${s.port}:8080"\n`;
  const named = [!s.dataPath && 'sn-data', !s.filesPath && 'sn-files', https && 'caddy-data', https && 'caddy-config'].filter(Boolean);
  files['docker-compose.yml'] = `${HEAD()}name: sharenouva

services:
  sharenouva:
${s.imageMode === 'build' ? '    build: .\n' : ''}    image: ${s.image}
    container_name: sharenouva
    restart: unless-stopped
${bind ? `    user: "${s.uid.includes(':') ? s.uid : s.uid + ':' + s.uid}"\n` : ''}    env_file: .env
${ports}    volumes:
      - ${vData}:/data
      - ${vFiles}:/srv/files
    # Endurecimento: sistema de ficheiros só de leitura, sem privilégios extra
    read_only: true
    tmpfs:
      - /tmp
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
${https ? `
  caddy:
    image: caddy:2-alpine
    container_name: sharenouva-caddy
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config
    depends_on:
      sharenouva:
        condition: service_healthy
` : ''}${named.length ? `\nvolumes:\n${named.map((n) => `  ${n}:\n`).join('')}` : ''}`;
  files['.env'] = HEAD() + ENV_COMMENT() + envLines(envMap(), 'single');
  if (https) files.Caddyfile = caddyfile('sharenouva:8080');
  if (s.access === 'proxy') files['nginx-sharenouva.conf'] = nginxConf(`127.0.0.1:${s.port}`);

  const steps = [];
  steps.push(s.imageMode === 'build'
    ? { t: 'Coloca os ficheiros junto ao código', p: `Copia o código do ShareNOUVA para o servidor e põe ${Object.keys(files).join(', ')} na mesma pasta do Dockerfile.` }
    : { t: 'Cria a pasta do serviço', p: `Põe ${Object.keys(files).join(', ')} numa pasta própria.`, cmd: 'mkdir -p ~/sharenouva && cd ~/sharenouva' });
  steps.push({ t: 'Protege o ficheiro de configuração', cmd: 'chmod 600 .env' });
  if (bind) steps.push({ t: 'Prepara as pastas do servidor', p: 'O container corre sem root, por isso as pastas têm de pertencer ao UID escolhido.', cmd: `sudo mkdir -p ${[s.dataPath, s.filesPath].filter(Boolean).map((p) => `"${p}"`).join(' ')} && sudo chown -R ${s.uid} ${[s.dataPath, s.filesPath].filter(Boolean).map((p) => `"${p}"`).join(' ')}` });
  if (s.access === 'domain') steps.push({ t: 'Aponta o domínio', p: `Cria um registo DNS A/AAAA de ${s.domain} para o IP público deste servidor e abre as portas 80 e 443.` });
  steps.push({ t: 'Lança!', cmd: `docker compose up -d${s.imageMode === 'build' ? ' --build' : ''}` });
  steps.push(...loginSteps('docker compose logs sharenouva'));
  steps.push({ t: 'Atualizar no futuro', cmd: s.imageMode === 'build' ? 'git pull && docker compose up -d --build' : 'docker compose pull && docker compose up -d' });
  return { files, steps };
}

function loginSteps(logsCmd) {
  const out = [];
  if (s.pwMode === 'boot') out.push({ t: 'Vai buscar a palavra-passe inicial', p: 'Aparece uma única vez nos logs do primeiro arranque.', cmd: logsCmd });
  out.push({ t: 'Entra na órbita', p: `Abre ${url()} e entra como “${s.adminUser}”.${s.pwMode === 'boot' ? ' Vais ter de escolher uma nova palavra-passe.' : ''}${s.require2fa ? ' A seguir configuras a 2FA.' : ''}` });
  if (adminPw()) out.push({ t: 'Limpa o segredo', p: 'Depois de entrares pela primeira vez, apaga a linha SN_ADMIN_PASSWORD do ficheiro de ambiente. Já não é usada.' });
  if (s.access === 'internal') out.push({ t: 'Confia no certificado (opcional)', p: 'Para os navegadores deixarem de avisar, instala nos dispositivos o certificado raiz do Caddy (root.crt, dentro do volume de dados do Caddy em pki/authorities/local/).' });
  return out;
}

/* ============================================================ Docker run */
function genDocker() {
  const files = {};
  const https = isHttps();
  const bind = !!(s.filesPath || s.dataPath);
  const vData = s.dataPath || 'sharenouva-data';
  const vFiles = s.filesPath || 'sharenouva-files';
  const uid = s.uid.includes(':') ? s.uid : `${s.uid}:${s.uid}`;
  files['sharenouva.env'] = HEAD() + ENV_COMMENT() + envLines(envMap(), 'none');
  if (https) files.Caddyfile = caddyfile('sharenouva:8080');
  if (s.access === 'proxy') files['nginx-sharenouva.conf'] = nginxConf(`127.0.0.1:${s.port}`);
  files['run.sh'] = `#!/bin/sh
${HEAD()}set -eu
cd "$(dirname "$0")"

docker network inspect sharenouva >/dev/null 2>&1 || docker network create sharenouva
${s.imageMode === 'build' ? 'docker build -t ' + s.image + ' .\n' : 'docker pull ' + s.image + '\n'}
docker rm -f sharenouva >/dev/null 2>&1 || true
docker run -d --name sharenouva --restart unless-stopped \\
  --network sharenouva \\
  --env-file sharenouva.env \\
${https ? '' : `  -p ${s.access === 'proxy' ? '127.0.0.1:' : ''}${s.port}:8080 \\\n`}  -v ${vData}:/data \\
  -v ${vFiles}:/srv/files \\
${bind ? `  --user ${uid} \\\n` : ''}  --read-only --tmpfs /tmp \\
  --security-opt no-new-privileges:true --cap-drop ALL \\
  ${s.image}
${https ? `
docker rm -f sharenouva-caddy >/dev/null 2>&1 || true
docker run -d --name sharenouva-caddy --restart unless-stopped \\
  --network sharenouva \\
  -p 80:80 -p 443:443 -p 443:443/udp \\
  -v "$(pwd)/Caddyfile:/etc/caddy/Caddyfile:ro" \\
  -v sharenouva-caddy-data:/data -v sharenouva-caddy-config:/config \\
  caddy:2-alpine
` : ''}
echo "✦ ShareNOUVA em órbita."
`;
  const steps = [
    { t: 'Coloca os ficheiros', p: s.imageMode === 'build' ? 'Põe run.sh, sharenouva.env (e Caddyfile) na pasta do código, junto ao Dockerfile.' : 'Põe os ficheiros numa pasta do servidor.' },
    { t: 'Protege a configuração', cmd: 'chmod 600 sharenouva.env && chmod +x run.sh' },
  ];
  if (bind) steps.push({ t: 'Prepara as pastas do servidor', cmd: `sudo mkdir -p ${[s.dataPath, s.filesPath].filter(Boolean).map((p) => `"${p}"`).join(' ')} && sudo chown -R ${uid} ${[s.dataPath, s.filesPath].filter(Boolean).map((p) => `"${p}"`).join(' ')}` });
  if (s.access === 'domain') steps.push({ t: 'Aponta o domínio', p: `Registo DNS de ${s.domain} para este servidor e portas 80 e 443 abertas.` });
  steps.push({ t: 'Lança!', cmd: './run.sh' });
  steps.push(...loginSteps('docker logs sharenouva'));
  steps.push({ t: 'Atualizar no futuro', p: 'Volta a correr o script. Os dados ficam nos volumes.', cmd: './run.sh' });
  return { files, steps };
}

/* ================================================================ Podman */
function genPodman() {
  const files = {};
  const https = isHttps();
  const img = imageRef();
  const vol = (path, named, target) => (path ? `Volume=${path}:${target}:Z` : `Volume=${named}.volume:${target}`);
  files['sharenouva.env'] = HEAD() + ENV_COMMENT() + envLines(envMap(), 'none');
  files['sharenouva.network'] = `${HEAD()}[Network]\nNetworkName=sharenouva\n`;
  if (!s.dataPath) files['sharenouva-data.volume'] = `${HEAD()}[Volume]\nVolumeName=sharenouva-data\n`;
  if (!s.filesPath) files['sharenouva-files.volume'] = `${HEAD()}[Volume]\nVolumeName=sharenouva-files\n`;
  files['sharenouva.container'] = `${HEAD()}[Unit]
Description=ShareNOUVA — partilha de ficheiros
After=network-online.target

[Container]
ContainerName=sharenouva
Image=${img}
EnvironmentFile=/etc/sharenouva/sharenouva.env
Network=sharenouva.network
${https ? '' : `PublishPort=${s.access === 'proxy' ? '127.0.0.1:' : ''}${s.port}:8080\n`}${vol(s.dataPath, 'sharenouva-data', '/data')}
${vol(s.filesPath, 'sharenouva-files', '/srv/files')}
${s.dataPath || s.filesPath ? `User=${s.uid.split(':')[0]}\nGroup=${s.uid.split(':')[1] || s.uid}\n` : ''}ReadOnly=true
Tmpfs=/tmp
NoNewPrivileges=true
DropCapability=ALL
HealthCmd=node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
HealthInterval=30s
${s.imageMode === 'registry' ? 'AutoUpdate=registry\n' : ''}
[Service]
Restart=always
TimeoutStartSec=300

[Install]
WantedBy=multi-user.target default.target
`;
  if (https) {
    files.Caddyfile = caddyfile('sharenouva:8080');
    files['sharenouva-caddy.container'] = `${HEAD()}[Unit]
Description=ShareNOUVA — HTTPS (Caddy)
Requires=sharenouva.service
After=sharenouva.service

[Container]
ContainerName=sharenouva-caddy
Image=docker.io/library/caddy:2-alpine
Network=sharenouva.network
PublishPort=80:80
PublishPort=443:443
PublishPort=443:443/udp
Volume=/etc/sharenouva/Caddyfile:/etc/caddy/Caddyfile:ro,Z
Volume=sharenouva-caddy-data:/data
Volume=sharenouva-caddy-config:/config

[Service]
Restart=always

[Install]
WantedBy=multi-user.target default.target
`;
  }
  if (s.access === 'proxy') files['nginx-sharenouva.conf'] = nginxConf(`127.0.0.1:${s.port}`);
  const units = Object.keys(files).filter((f) => /\.(container|network|volume)$/.test(f));
  const steps = [];
  if (s.imageMode === 'build') steps.push({ t: 'Constrói a imagem', p: 'Na pasta do código (onde está o Dockerfile):', cmd: `sudo podman build -t ${img} .` });
  steps.push({ t: 'Instala a configuração', cmd: `sudo mkdir -p /etc/sharenouva && sudo install -m 600 sharenouva.env${https ? ' Caddyfile' : ''} /etc/sharenouva/` });
  if (s.dataPath || s.filesPath) steps.push({ t: 'Prepara as pastas do servidor', cmd: `sudo mkdir -p ${[s.dataPath, s.filesPath].filter(Boolean).map((p) => `"${p}"`).join(' ')} && sudo chown -R ${s.uid} ${[s.dataPath, s.filesPath].filter(Boolean).map((p) => `"${p}"`).join(' ')}` });
  steps.push({ t: 'Instala os Quadlets', p: 'O Podman transforma-os em serviços systemd (Podman 4.4 ou mais recente).', cmd: `sudo cp ${units.join(' ')} /etc/containers/systemd/ && sudo systemctl daemon-reload` });
  if (s.access === 'domain') steps.push({ t: 'Aponta o domínio', p: `Registo DNS de ${s.domain} para este servidor e portas 80 e 443 abertas.` });
  steps.push({ t: 'Lança!', cmd: `sudo systemctl start sharenouva${https ? ' sharenouva-caddy' : ''}` });
  steps.push(...loginSteps('sudo journalctl -u sharenouva --no-pager | grep -A3 "Primeiro arranque"'));
  if (s.imageMode === 'registry') steps.push({ t: 'Atualizações automáticas (opcional)', cmd: 'sudo systemctl enable --now podman-auto-update.timer' });
  return { files, steps };
}

/* ======================================================== VM / LXC Linux */
function genVm() {
  const https = isHttps();
  const data = s.dataPath || '/var/lib/sharenouva';
  const filesDir = s.filesPath || '/srv/sharenouva';
  const env = envMap({
    SN_PORT: https ? '8080' : s.port,
    SN_HOST: https ? '127.0.0.1' : s.access === 'proxy' ? '127.0.0.1' : '0.0.0.0',
    SN_DATA: data,
    SN_ROOT: filesDir,
  });
  const appPort = https ? '8080' : s.port;
  const caddy = https ? caddyfile(`127.0.0.1:${appPort}`).replace(HEAD(), '') : '';
  const script = `#!/usr/bin/env bash
${HEAD()}# Instalador para VM / LXC Linux com systemd (Debian, Ubuntu, Rocky, Alma, Fedora, Proxmox LXC…)
# Uso: sudo bash install-sharenouva.sh${s.sourceMode === 'local' ? ' [pasta-do-codigo]' : ''}
# Pode ser corrido outra vez para atualizar: os dados e a configuração mantêm-se.
set -euo pipefail

INSTALL_DIR='/opt/sharenouva'
DATA_DIR='${data}'
FILES_DIR='${filesDir}'
SVC_USER='sharenouva'
APP_PORT='${appPort}'
SOURCE_MODE='${s.sourceMode}'
SOURCE_URL='${s.sourceMode === 'local' ? '' : s.sourceUrl}'
HTTPS='${https ? 'yes' : 'no'}'
OPEN_FIREWALL='${s.openFirewall ? 'yes' : 'no'}'

say()  { printf '\\033[1;35m✦\\033[0m %s\\n' "$*"; }
fail() { printf '\\033[1;31m✖ %s\\033[0m\\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Corre como root: sudo bash $0"
command -v systemctl >/dev/null || fail "Este instalador precisa de systemd"
if command -v apt-get >/dev/null; then PKG=apt
elif command -v dnf >/dev/null; then PKG=dnf
else fail "Distribuição não suportada (precisa de apt ou dnf)"; fi
pkg_install() {
  if [ "$PKG" = apt ]; then DEBIAN_FRONTEND=noninteractive apt-get install -y -q "$@"
  else dnf install -y -q "$@"; fi
}

say "A preparar dependências…"
[ "$PKG" = apt ] && apt-get update -q
pkg_install curl ca-certificates tar ${s.sourceMode === 'git' ? 'git ' : ''}gnupg

node_ok() {
  command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'
}
if ! node_ok; then
  say "A instalar Node.js 24 (NodeSource)…"
  if [ "$PKG" = apt ]; then curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  else curl -fsSL https://rpm.nodesource.com/setup_24.x | bash -; fi
  pkg_install nodejs
fi
node_ok || fail "É preciso Node.js 22.13 ou mais recente"
NODE_BIN="$(command -v node)"

id "$SVC_USER" >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$SVC_USER"

say "A obter o ShareNOUVA…"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
case "$SOURCE_MODE" in
  git)     git clone --depth 1 "$SOURCE_URL" "$TMP/src" ;;
  tarball) mkdir -p "$TMP/src" && curl -fsSL "$SOURCE_URL" | tar -xz -C "$TMP/src" --strip-components=1 ;;
  local)   SRC="\${1:-$(cd "$(dirname "$0")" && pwd)}"
           [ -f "$SRC/launcher.js" ] || fail "Não encontrei launcher.js em $SRC. Põe este script na pasta do código ou indica-a como argumento."
           mkdir -p "$TMP/src" && cp -a "$SRC/launcher.js" "$SRC/cli.js" "$SRC/server.js" "$SRC/package.json" "$SRC/lib" "$SRC/public" "$TMP/src/" ;;
esac
[ -f "$TMP/src/launcher.js" ] && [ -d "$TMP/src/lib" ] || fail "O código obtido não parece ser o ShareNOUVA"
mkdir -p "$INSTALL_DIR"
rm -rf "$INSTALL_DIR/lib" "$INSTALL_DIR/public"
cp -a "$TMP/src/launcher.js" "$TMP/src/cli.js" "$TMP/src/server.js" "$TMP/src/package.json" "$TMP/src/lib" "$TMP/src/public" "$INSTALL_DIR/"
chown -R root:root "$INSTALL_DIR" && chmod -R u=rwX,go=rX "$INSTALL_DIR"

say "A preparar pastas…"
mkdir -p "$DATA_DIR" "$FILES_DIR"
chown "$SVC_USER:$SVC_USER" "$DATA_DIR" "$FILES_DIR"
chmod 750 "$DATA_DIR"

mkdir -p /etc/sharenouva
if [ ! -f /etc/sharenouva/sharenouva.env ]; then
  say "A escrever /etc/sharenouva/sharenouva.env…"
  cat > /etc/sharenouva/sharenouva.env <<'SNENV'
${ENV_COMMENT()}${envLines(env, 'double')}SNENV
else
  say "Configuração existente mantida (/etc/sharenouva/sharenouva.env)"
fi
chown root:"$SVC_USER" /etc/sharenouva/sharenouva.env && chmod 640 /etc/sharenouva/sharenouva.env

say "A criar o serviço systemd…"
cat > /etc/systemd/system/sharenouva.service <<SNUNIT
[Unit]
Description=ShareNOUVA — partilha de ficheiros
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$INSTALL_DIR
EnvironmentFile=/etc/sharenouva/sharenouva.env
ExecStart=$NODE_BIN $INSTALL_DIR/launcher.js
Restart=on-failure
RestartSec=3
UMask=0027
# Endurecimento
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
ProtectClock=true
RestrictSUIDSGID=true
RestrictRealtime=true
RestrictNamespaces=true
LockPersonality=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=$( [ "$APP_PORT" -lt 1024 ] && echo CAP_NET_BIND_SERVICE || true )
AmbientCapabilities=$( [ "$APP_PORT" -lt 1024 ] && echo CAP_NET_BIND_SERVICE || true )
ReadWritePaths=$DATA_DIR $FILES_DIR

[Install]
WantedBy=multi-user.target
SNUNIT
systemctl daemon-reload
systemctl enable --now sharenouva
systemctl restart sharenouva
${https ? `
say "A instalar o Caddy (HTTPS automático)…"
if ! command -v caddy >/dev/null; then
  if [ "$PKG" = apt ]; then
    pkg_install debian-keyring debian-archive-keyring apt-transport-https
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -q && pkg_install caddy
  else
    dnf install -y -q 'dnf-command(copr)' && dnf copr enable -y @caddy/caddy && pkg_install caddy
  fi
fi
cat > /etc/caddy/Caddyfile <<'SNCADDY'
${caddy}SNCADDY
systemctl enable --now caddy
systemctl reload caddy
` : ''}
if [ "$OPEN_FIREWALL" = yes ]; then
  PORTS="${https ? '80 443' : '$APP_PORT'}"
  if command -v ufw >/dev/null && ufw status | grep -q active; then
    for p in $PORTS; do ufw allow "$p/tcp" >/dev/null; done; say "Firewall (ufw) aberta: $PORTS"
  elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
    for p in $PORTS; do firewall-cmd --permanent --add-port="$p/tcp" >/dev/null; done
    firewall-cmd --reload >/dev/null; say "Firewall (firewalld) aberta: $PORTS"
  fi
fi

say "A aguardar o arranque…"
for i in $(seq 1 30); do
  curl -fsS "http://127.0.0.1:$APP_PORT/api/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS "http://127.0.0.1:$APP_PORT/api/health" >/dev/null || fail "O serviço não respondeu. Vê: journalctl -u sharenouva -e"

echo
say "ShareNOUVA em órbita → ${https ? `https://${s.domain}` : s.access === 'proxy' ? 'atrás do teu proxy em 127.0.0.1:$APP_PORT' : 'http://$(hostname -I | cut -d" " -f1):$APP_PORT'}"
if [ -f "$DATA_DIR/initial-admin-password.txt" ]; then
  say "Credenciais iniciais (troca obrigatória no primeiro login):"
  sed 's/^/    /' "$DATA_DIR/initial-admin-password.txt"
fi
`;
  const files = { 'install-sharenouva.sh': script };
  if (s.access === 'proxy') files['nginx-sharenouva.conf'] = nginxConf(`127.0.0.1:${appPort}`);
  const steps = [];
  if (s.sourceMode === 'local') steps.push({ t: 'Copia o código para o servidor', p: 'Põe o install-sharenouva.sh dentro da pasta do ShareNOUVA (junto ao server.js) e envia a pasta para a VM.', cmd: 'scp -r ShareNOUVA utilizador@servidor:~/' });
  else steps.push({ t: 'Envia o instalador', cmd: 'scp install-sharenouva.sh utilizador@servidor:~/' });
  if (s.access === 'domain') steps.push({ t: 'Aponta o domínio', p: `Registo DNS de ${s.domain} para este servidor e portas 80 e 443 abertas no router ou na cloud.` });
  steps.push({ t: 'Instala', p: 'Na VM ou no container LXC:', cmd: s.sourceMode === 'local' ? 'cd ~/ShareNOUVA && sudo bash install-sharenouva.sh' : 'sudo bash ~/install-sharenouva.sh' });
  if (s.filesPath && s.filesPath.startsWith('/home')) steps.push({ t: 'Atenção a /home', p: 'O serviço usa ProtectHome=true. Escolhe uma pasta fora de /home, ou retira essa linha do serviço.' });
  steps.push(...loginSteps('sudo journalctl -u sharenouva --no-pager | grep -A3 "Primeiro arranque"').map((x) => (x.t === 'Limpa o segredo' ? { ...x, cmd: "sudo sed -i '/^SN_ADMIN_PASSWORD=/d' /etc/sharenouva/sharenouva.env" } : x)));
  steps.push({ t: 'Gerir o serviço', cmd: 'sudo systemctl status sharenouva   ·   sudo journalctl -u sharenouva -f' });
  steps.push({ t: 'Atualizar no futuro', p: 'Volta a correr o instalador com o código novo. Os dados e a configuração mantêm-se.' });
  return { files, steps };
}

/* ============================================================ Kubernetes */
function genK8s() {
  const https = isHttps();
  const ns = s.namespace;
  const env = envMap();
  const secret = env.SN_ADMIN_PASSWORD;
  delete env.SN_ADMIN_PASSWORD;
  const sc = s.storageClass ? `  storageClassName: ${s.storageClass}\n` : '';
  const pvc = (name, size) => `---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: ${name}
  namespace: ${ns}
spec:
  accessModes: ["ReadWriteOnce"]
${sc}  resources:
    requests:
      storage: ${size}
`;
  let y = `${HEAD()}# Aplicar com: kubectl apply -f sharenouva.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: ${ns}
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: sharenouva-config
  namespace: ${ns}
data:
${Object.entries(env).map(([k, v]) => `  ${k}: ${yq(v)}`).join('\n')}
${secret ? `---
apiVersion: v1
kind: Secret
metadata:
  name: sharenouva-admin
  namespace: ${ns}
type: Opaque
stringData:
  SN_ADMIN_PASSWORD: ${yq(secret)}
` : ''}${pvc('sharenouva-data', s.dataSize)}${pvc('sharenouva-files', s.filesSize)}---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: sharenouva
  namespace: ${ns}
  labels: { app: sharenouva }
spec:
  replicas: 1                 # SQLite: uma única réplica
  strategy: { type: Recreate }
  selector:
    matchLabels: { app: sharenouva }
  template:
    metadata:
      labels: { app: sharenouva }
    spec:
      securityContext:
        runAsNonRoot: true
        runAsUser: 1000
        runAsGroup: 1000
        fsGroup: 1000
        seccompProfile: { type: RuntimeDefault }
      containers:
        - name: sharenouva
          image: ${s.image}
          imagePullPolicy: IfNotPresent
          ports:
            - { name: http, containerPort: 8080 }
          envFrom:
            - configMapRef: { name: sharenouva-config }
${secret ? '            - secretRef: { name: sharenouva-admin }\n' : ''}          volumeMounts:
            - { name: data, mountPath: /data }
            - { name: files, mountPath: /srv/files }
            - { name: tmp, mountPath: /tmp }
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities: { drop: ["ALL"] }
          readinessProbe:
            httpGet: { path: /api/health, port: http }
            periodSeconds: 10
          livenessProbe:
            httpGet: { path: /api/health, port: http }
            initialDelaySeconds: 15
            periodSeconds: 30
          resources:
            requests: { cpu: 50m, memory: 96Mi }
            limits: { memory: 512Mi }
      volumes:
        - name: data
          persistentVolumeClaim: { claimName: sharenouva-data }
        - name: files
          persistentVolumeClaim: { claimName: sharenouva-files }
        - name: tmp
          emptyDir: {}
---
apiVersion: v1
kind: Service
metadata:
  name: sharenouva
  namespace: ${ns}
spec:
  selector: { app: sharenouva }
  ports:
    - { name: http, port: 80, targetPort: http }
`;
  if (https) {
    y += `---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: sharenouva
  namespace: ${ns}
  annotations:
${s.access === 'domain' && s.clusterIssuer ? `    cert-manager.io/cluster-issuer: ${s.clusterIssuer}\n` : ''}    nginx.ingress.kubernetes.io/proxy-body-size: "0"
    nginx.ingress.kubernetes.io/proxy-request-buffering: "off"
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
    nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"
spec:
  ingressClassName: ${s.ingressClass}
  tls:
    - hosts: [${yq(s.domain)}]
      secretName: sharenouva-tls
  rules:
    - host: ${yq(s.domain)}
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service: { name: sharenouva, port: { name: http } }
`;
  }
  const steps = [];
  if (s.imageMode === 'build') steps.push({ t: 'Publica a imagem', p: 'O cluster tem de conseguir descarregar a imagem. Constrói e envia-a para o teu registo:', cmd: `docker build -t ${s.image} . && docker push ${s.image}` });
  steps.push({ t: 'Aplica', cmd: 'kubectl apply -f sharenouva.yaml' });
  steps.push({ t: 'Acompanha o arranque', cmd: `kubectl -n ${ns} rollout status deploy/sharenouva` });
  if (s.pwMode === 'boot') steps.push({ t: 'Vai buscar a palavra-passe inicial', cmd: `kubectl -n ${ns} logs deploy/sharenouva | grep -A3 "Primeiro arranque"` });
  if (!https) steps.push({ t: 'Acede', p: 'Sem Ingress, usa um port-forward (ou muda o Service para LoadBalancer/NodePort):', cmd: `kubectl -n ${ns} port-forward svc/sharenouva 8080:80` });
  else steps.push({ t: 'Entra na órbita', p: `Abre https://${s.domain} e entra como “${s.adminUser}”.${s.access === 'internal' ? ' Com tls interno, garante que o Ingress tem um certificado (cert-manager com um ClusterIssuer CA, por exemplo).' : ''}` });
  if (secret) steps.push({ t: 'Limpa o segredo', p: 'Depois do primeiro login, apaga o Secret. A palavra-passe já está guardada (cifrada) na base de dados.', cmd: `kubectl -n ${ns} delete secret sharenouva-admin` });
  return { files: { 'sharenouva.yaml': y }, steps };
}

/* ---------------------------------------------------------- pontuação */
function score() {
  let p = 0;
  const tips = [];
  if (isHttps()) p += 25; else if (s.access === 'proxy') p += 20; else tips.push('usa HTTPS');
  if (s.require2fa) p += 20; else tips.push('2FA obrigatória');
  if (Number(s.lockoutThreshold) <= 5) p += 10; else tips.push('menos falhas até trancar');
  if (Number(s.minPw) >= 12) p += 10; else if (Number(s.minPw) >= 10) p += 6; else tips.push('palavras-passe maiores');
  if (Number(s.sessionHours) <= 12) p += 10; else tips.push('sessões mais curtas');
  if (s.pwMode === 'boot') p += 15; else if (s.pwMode === 'generate') p += 10; else p += 5;
  p += 10; // endurecimento (read-only, sem privilégios, systemd sandbox) é sempre aplicado
  return { p: Math.min(100, p), tips };
}

/* ------------------------------------------------------------ render */
let current = { files: {}, steps: [] };
function update() {
  readForm();
  save();
  syncVisibility();
  const errors = validate();
  current = { compose: genCompose, docker: genDocker, podman: genPodman, vm: genVm, k8s: genK8s }[s.target]();
  current.errors = errors;
  const names = ['Passos', ...Object.keys(current.files)];
  if (!names.includes(activeTab)) activeTab = 'Passos';
  const tabs = $('#tabs');
  tabs.replaceChildren(...names.map((n) => {
    const b = document.createElement('button');
    b.type = 'button'; b.role = 'tab'; b.className = `tab ${n === 'Passos' ? 'steps' : ''} ${n === activeTab ? 'on' : ''}`;
    b.textContent = n === 'Passos' ? '✦ Passos' : n;
    b.addEventListener('click', () => { activeTab = n; update(); });
    return b;
  }));
  renderBody();
  const sc = score();
  $('#score').innerHTML = '';
  const lbl = document.createElement('div'); lbl.className = 'lbl';
  const l1 = document.createElement('span'); l1.textContent = 'Nível de blindagem';
  const l2 = document.createElement('b'); l2.textContent = `${sc.p}%`;
  lbl.append(l1, l2);
  const bar = document.createElement('div'); bar.className = 'bar';
  const fill = document.createElement('i'); fill.style.width = sc.p + '%'; bar.append(fill);
  $('#score').append(lbl, bar);
  $('#score').title = sc.tips.length ? 'Para subir: ' + sc.tips.join(', ') : 'Escudos no máximo ✦';
  const nErr = Object.keys(errors).filter((k) => form.elements[k] && !form.elements[k].closest('.hidden')).length;
  $('#dl-all').disabled = nErr > 0;
  $('#dl-all').title = nErr ? 'Corrige os campos assinalados' : '';
}

function renderBody() {
  const wrap = $('.code-wrap');
  const pre = $('#code');
  wrap.querySelector('.steps-view')?.remove();
  if (activeTab === 'Passos') {
    pre.classList.add('hidden'); $('#copy').classList.add('hidden'); $('#dl-one').classList.add('hidden');
    const view = document.createElement('div'); view.className = 'steps-view';
    const ol = document.createElement('ol');
    for (const st of current.steps) {
      const li = document.createElement('li');
      const h4 = document.createElement('h4'); h4.textContent = st.t; li.append(h4);
      if (st.p) { const p = document.createElement('p'); p.textContent = st.p; li.append(p); }
      if (st.cmd) {
        const c = document.createElement('div'); c.className = 'cmd';
        const code = document.createElement('code'); code.textContent = st.cmd;
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-sm'; b.textContent = 'Copiar';
        b.addEventListener('click', () => copy(st.cmd));
        c.append(code, b); li.append(c);
      }
      ol.append(li);
    }
    view.append(ol);
    wrap.append(view);
    return;
  }
  pre.classList.remove('hidden'); $('#copy').classList.remove('hidden'); $('#dl-one').classList.remove('hidden');
  const text = current.files[activeTab];
  const code = pre.firstElementChild;
  code.replaceChildren(...text.split('\n').flatMap((line, i, arr) => {
    const t = line.trimStart();
    let node;
    if (t.startsWith('#') && !t.startsWith('#!')) { node = document.createElement('span'); node.className = 'c'; node.textContent = line; }
    else node = document.createTextNode(line);
    return i < arr.length - 1 ? [node, document.createTextNode('\n')] : [node];
  }));
}

$('#copy').addEventListener('click', () => copy(current.files[activeTab]));
$('#dl-one').addEventListener('click', () => download(activeTab, new TextEncoder().encode(current.files[activeTab])));
$('#dl-all').addEventListener('click', () => {
  const entries = Object.entries(current.files);
  const readme = `ShareNOUVA — pacote de lançamento (${TARGETS.find((t) => t[0] === s.target)[2]})\n\n` +
    current.steps.map((st, i) => `${i + 1}. ${st.t}\n${st.p ? '   ' + st.p + '\n' : ''}${st.cmd ? '   $ ' + st.cmd + '\n' : ''}`).join('\n');
  entries.push(['LEIA-ME.txt', readme]);
  download(`sharenouva-${s.target}.zip`, zip(entries.map(([n, t]) => [n, new TextEncoder().encode(t), n.endsWith('.sh')])));
});

/* ----------------------------------------------------------- helpers */
let toastEl;
function toast(msg) {
  if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast'; document.body.append(toastEl); }
  toastEl.textContent = msg; toastEl.classList.add('in');
  clearTimeout(toastEl.t); toastEl.t = setTimeout(() => toastEl.classList.remove('in'), 1800);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copiado ✦'); }
  catch { toast('Não foi possível copiar'); }
}
function download(name, bytes) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes]));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zip(files) {
  const enc = new TextEncoder();
  const parts = []; const central = []; let off = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const [name, data, exec] of files) {
    const n = enc.encode('sharenouva/' + name);
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, n.length, true);
    parts.push(new Uint8Array(lh.buffer), n, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, (3 << 8) | 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, n.length, true);
    ch.setUint32(38, ((exec ? 0o100755 : 0o100644) << 16) >>> 0, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), n);
    off += 30 + n.length + data.length;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)]);
}

/* --------------------------------------------------------- estrelas */
(function stars() {
  const c = $('#stars'); const ctx = c.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w, h, st = [];
  function size() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    w = c.width = innerWidth * dpr; h = c.height = innerHeight * dpr;
    c.style.width = innerWidth + 'px'; c.style.height = innerHeight + 'px';
    st = Array.from({ length: Math.min(320, (innerWidth * innerHeight) / 4500) }, () => ({ x: Math.random() * w, y: Math.random() * h, z: Math.random(), t: Math.random() * 6 }));
  }
  function frame(t) {
    ctx.clearRect(0, 0, w, h);
    for (const p of st) {
      if (!reduce) { p.y += 0.03 + p.z * 0.12; if (p.y > h) { p.y = 0; p.x = Math.random() * w; } }
      ctx.globalAlpha = (0.3 + p.z * 0.7) * (reduce ? 0.8 : 0.55 + 0.45 * Math.sin(t / 900 + p.t));
      ctx.fillStyle = p.z > 0.8 ? '#ffe9c4' : '#dcd6ff';
      ctx.beginPath(); ctx.arc(p.x, p.y, 0.4 + p.z * 1.3, 0, 7); ctx.fill();
    }
    if (!reduce) requestAnimationFrame(frame);
  }
  addEventListener('resize', size); size(); requestAnimationFrame(frame);
})();

writeForm();
update();
