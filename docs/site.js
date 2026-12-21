/* ✦ ShareNOUVA — página de apresentação: guias por plataforma, botões de copiar, galeria e estrelas. */
(() => {
  const REPO = 'diogocarril16/sharenouva';
  const IMAGE = 'ghcr.io/diogocarril16/sharenouva:latest';
  const RAW = `https://raw.githubusercontent.com/${REPO}/main`;
  const COMPOSE_URL = `${RAW}/docker-compose.yml`;
  const QUADLET_URL = `${RAW}/deploy/podman/sharenouva.container`;
  const RUN_FLAGS = `-p 8080:8080 -v sharenouva-data:/data -v sharenouva-files:/srv/files --read-only --tmpfs /tmp --security-opt no-new-privileges --cap-drop ALL`;

  // Igual ao docker-compose.yml do repositório (há um teste que o confirma).
  const COMPOSE = `# ✦ ShareNOUVA — https://diogocarril16.github.io/ShareNOUVA/
# Arrancar:                          docker compose up -d
# Palavra-passe inicial do admin:    docker compose logs sharenouva
# Atualizar:                         docker compose pull && docker compose up -d
name: sharenouva

services:
  sharenouva:
    image: ghcr.io/diogocarril16/sharenouva:latest
    container_name: sharenouva
    restart: unless-stopped
    ports:
      - "8080:8080"              # troca o primeiro número para usar outra porta
    environment:
      TZ: "Europe/Lisbon"
    volumes:
      - sn-data:/data            # contas, definições e chaves
      - sn-files:/srv/files      # ficheiros partilhados (ou uma pasta tua, ex.: /mnt/dados:/srv/files)
    # Endurecimento: sem root, sistema de ficheiros só de leitura, sem privilégios extra
    read_only: true
    tmpfs:
      - /tmp
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL

volumes:
  sn-data:
  sn-files:
`;

  /* ---------------------------------------------------------------- guias
     Cada passo: { t: título, p?: texto (HTML nosso, estático), cmd?: comando, shell?: etiqueta, hint?: texto } */
  const GUIDES = {
    windows: {
      intro: 'Para <b>Windows 10 e 11</b>. O Docker Desktop trata de tudo; tu só colas uns comandos no <b>PowerShell</b>.',
      steps: [
        { t: 'Instala o Docker Desktop', p: 'Descarrega em <a href="https://www.docker.com/products/docker-desktop/" rel="noopener">docker.com/products/docker-desktop</a>, instala e abre-o. Se pedir para ativar o WSL 2, aceita e reinicia o PC. Está pronto quando aparecer “Engine running”.' },
        { t: 'Abre o PowerShell e cria uma pasta', p: 'Menu Iniciar → escreve <b>PowerShell</b> → Enter. Depois:', shell: 'PowerShell', cmd: 'mkdir "$HOME\\sharenouva"; cd "$HOME\\sharenouva"' },
        { t: 'Descarrega a configuração', shell: 'PowerShell', cmd: `curl.exe -fsSLo docker-compose.yml ${COMPOSE_URL}` },
        { t: 'Lança o ShareNOUVA', shell: 'PowerShell', cmd: 'docker compose up -d', hint: 'Na primeira vez descarrega a imagem. Demora uns segundos.' },
        { t: 'Vê a palavra-passe do admin', p: 'Procura a linha “Primeiro arranque”: tem o utilizador e a palavra-passe inicial.', shell: 'PowerShell', cmd: 'docker compose logs sharenouva' },
        { t: 'Abre no navegador', shell: 'PowerShell', cmd: 'start http://localhost:8080', hint: 'Noutros PCs da rede usa http://IP-deste-PC:8080 (vês o IP com ipconfig). Se o Windows perguntar pela firewall, permite em redes privadas.' },
      ],
      note: 'Queres partilhar uma pasta que já tens, por exemplo <code>D:\\Partilha</code>? Abre a configuração com <code>notepad docker-compose.yml</code>, troca <code>sn-files:/srv/files</code> por <code>D:/Partilha:/srv/files</code>, guarda e corre outra vez <code>docker compose up -d</code>.',
    },
    mac: {
      intro: 'Para <b>macOS</b>, tanto em Macs com chip Apple como Intel. Tudo no <b>Terminal</b>.',
      steps: [
        { t: 'Instala o Docker Desktop', p: 'Descarrega em <a href="https://www.docker.com/products/docker-desktop/" rel="noopener">docker.com/products/docker-desktop</a> (escolhe Apple Silicon ou Intel), arrasta para Aplicações e abre-o. Está pronto quando a baleia na barra de menus parar de se mexer.' },
        { t: 'Abre o Terminal e cria uma pasta', p: 'Spotlight (⌘ Espaço) → <b>Terminal</b>. Depois:', shell: 'Terminal', cmd: 'mkdir -p ~/sharenouva && cd ~/sharenouva' },
        { t: 'Descarrega a configuração', shell: 'Terminal', cmd: `curl -fsSLO ${COMPOSE_URL}` },
        { t: 'Lança o ShareNOUVA', shell: 'Terminal', cmd: 'docker compose up -d' },
        { t: 'Vê a palavra-passe do admin', p: 'Procura a linha “Primeiro arranque”.', shell: 'Terminal', cmd: 'docker compose logs sharenouva' },
        { t: 'Abre no navegador', shell: 'Terminal', cmd: 'open http://localhost:8080', hint: 'Noutros dispositivos da rede usa http://IP-deste-Mac:8080 (Definições do Sistema → Rede).' },
      ],
      note: 'Para partilhar uma pasta tua, edita com <code>open -e docker-compose.yml</code> e troca <code>sn-files:/srv/files</code> por, por exemplo, <code>~/Partilha:/srv/files</code>. Depois corre <code>docker compose up -d</code>.',
    },
    linux: {
      intro: 'Para servidores e PCs <b>Linux</b>: Debian, Ubuntu, Fedora, Raspberry Pi OS, Proxmox (numa VM ou LXC)…',
      steps: [
        { t: 'Instala o Docker (se ainda não tens)', p: 'Script oficial da Docker. Se já tens o Docker, salta este passo.', shell: 'bash', cmd: 'curl -fsSL https://get.docker.com | sudo sh' },
        { t: 'Cria uma pasta e descarrega a configuração', shell: 'bash', cmd: `mkdir -p ~/sharenouva && cd ~/sharenouva && curl -fsSLO ${COMPOSE_URL}` },
        { t: 'Lança o ShareNOUVA', shell: 'bash', cmd: 'sudo docker compose up -d' },
        { t: 'Vê a palavra-passe do admin', shell: 'bash', cmd: 'sudo docker compose logs sharenouva' },
        { t: 'Abre no navegador', p: 'Noutro PC da rede abre <code>http://IP-do-servidor:8080</code>. Para veres o IP:', shell: 'bash', cmd: 'hostname -I' },
        { t: 'Prefere um único comando?', p: 'Em vez do Compose, também podes lançar tudo com <code>docker run</code>:', shell: 'bash', cmd: `sudo docker run -d --name sharenouva --restart unless-stopped ${RUN_FLAGS} ${IMAGE}` },
      ],
      note: 'Para partilhar uma pasta do servidor (ex.: <code>/mnt/dados</code>): dá-a ao utilizador do container com <code>sudo chown -R 1000:1000 /mnt/dados</code>, troca <code>sn-files:/srv/files</code> por <code>/mnt/dados:/srv/files</code> no <code>docker-compose.yml</code> e corre <code>sudo docker compose up -d</code>. Se a pasta já tem dono, em vez do chown acrescenta <code>user: "UID:GID"</code> desse dono ao serviço.',
    },
    podman: {
      intro: '<b>Podman</b>: sem daemon e sem root. Os comandos são os mesmos em Linux e no Windows/macOS com o <b>Podman Desktop</b>.',
      steps: [
        { t: 'Instala o Podman', p: 'Linux: <code>sudo apt install podman</code> (Debian/Ubuntu) ou <code>sudo dnf install podman</code> (Fedora/RHEL). Windows e macOS: instala o <a href="https://podman-desktop.io/" rel="noopener">Podman Desktop</a> e cria a máquina Podman quando ele pedir (ou com o comando abaixo).', shell: 'Windows / macOS', cmd: 'podman machine init; podman machine start' },
        { t: 'Lança o ShareNOUVA', shell: 'terminal', cmd: `podman run -d --name sharenouva ${RUN_FLAGS} ${IMAGE}` },
        { t: 'Vê a palavra-passe do admin', shell: 'terminal', cmd: 'podman logs sharenouva' },
        { t: 'Abre no navegador', p: 'Abre <code>http://localhost:8080</code>. Noutros PCs da rede: <code>http://IP-desta-máquina:8080</code>.' },
        { t: 'Arranque automático no Linux (opcional)', p: 'Com Quadlet (Podman 4.4+), o ShareNOUVA passa a ser um serviço do systemd que arranca com a máquina. Troca o container manual pelo serviço:', shell: 'bash', cmd: `podman rm -f sharenouva\nmkdir -p ~/.config/containers/systemd\ncurl -fsSLo ~/.config/containers/systemd/sharenouva.container ${QUADLET_URL}\nsystemctl --user daemon-reload\nsystemctl --user start sharenouva\nloginctl enable-linger "$USER"`, hint: 'O último comando mantém o serviço a correr mesmo sem sessão iniciada. Os volumes (dados e ficheiros) mantêm-se.' },
      ],
      note: 'Com pastas tuas em sistemas com SELinux (Fedora, RHEL), acrescenta <code>:Z</code> ao volume, por exemplo <code>-v /mnt/dados:/srv/files:Z</code>.',
    },
    nas: {
      intro: '<b>Synology</b> (Container Manager), <b>UGREEN</b> (Docker), <b>QNAP</b> (Container Station), <b>Unraid</b>, <b>TrueNAS</b>, <b>CasaOS</b> e <b>Portainer</b> aceitam um “projeto” ou “stack” Docker Compose. É só colar.',
      steps: [
        { t: 'Abre a app de containers do NAS', p: 'Synology: <b>Container Manager → Projeto → Criar</b>. UGREEN: <b>Docker → Projeto → Criar</b>. QNAP: <b>Container Station → Aplicações → Criar</b>. Portainer: <b>Stacks → Add stack</b>. Unraid: plugin <b>Compose Manager</b>.' },
        { t: 'Dá-lhe um nome e escolhe uma pasta', p: 'Nome: <code>sharenouva</code>. Se pedir uma pasta para o projeto, cria por exemplo <code>docker/sharenouva</code>.' },
        { t: 'Cola esta configuração', shell: 'docker-compose.yml', cmd: COMPOSE },
        { t: 'Cria e inicia', p: 'O NAS descarrega a imagem e arranca o container. A palavra-passe inicial do admin aparece nos <b>registos (logs)</b> do container <code>sharenouva</code>, na linha “Primeiro arranque”.' },
        { t: 'Abre no navegador', p: 'Em qualquer PC da rede: <code>http://IP-do-NAS:8080</code>.' },
      ],
      note: 'Para partilhar pastas que já tens no NAS, troca <code>sn-files:/srv/files</code> pelo caminho da pasta (Synology: <code>/volume1/Partilha:/srv/files</code>) e acrescenta ao serviço <code>user: "UID:GID"</code> do dono dessa pasta (no Synology o primeiro utilizador costuma ser <code>1026:100</code>; confirma com <code>id</code> por SSH). Se a porta 8080 já estiver ocupada, usa outra, por exemplo <code>"8090:8080"</code>.',
    },
    more: {
      intro: 'Casos à medida. O <a href="assistente.html">assistente de configuração</a> faz as perguntas e gera os ficheiros prontos a usar, no teu navegador.',
      steps: [
        { t: 'VM ou LXC Linux sem containers', p: 'Debian, Ubuntu, Rocky, Proxmox LXC… Instala o Node.js e corre o ShareNOUVA como serviço do systemd. <a href="assistente.html">Gerar o script de instalação →</a>' },
        { t: 'HTTPS com o teu domínio', p: 'Certificado Let’s Encrypt automático com o Caddy, ou HTTPS só na rede local. <a href="assistente.html">Gerar a configuração →</a>' },
        { t: 'Atrás de um proxy (Nginx Proxy Manager, Traefik, nginx)', p: 'Diz ao ShareNOUVA em que proxy confiar, para ver o IP real dos utilizadores e saber que a ligação é HTTPS. Acrescenta ao <code>environment</code> do compose, com o IP do teu proxy:', shell: 'docker-compose.yml', cmd: '      SN_TRUST_PROXY: "192.168.1.10"' },
        { t: 'Kubernetes', p: 'Deployment, Service, PVCs e Ingress (k3s, k8s, MicroK8s). <a href="assistente.html">Gerar os manifestos →</a>' },
        { t: 'A partir do código', p: 'Precisas só do Node.js 22.13 ou mais recente. Sem <code>npm install</code>: não há dependências.', shell: 'bash', cmd: `git clone https://github.com/${REPO}.git\ncd sharenouva\nnpm start` },
      ],
    },
  };

  /* -------------------------------------------------------------- copiar */
  const toastEl = document.getElementById('toast');
  let toastT;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.append(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch {}
      ta.remove();
      return ok;
    }
  }
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('button.copy');
    if (!btn) return;
    const src = btn.dataset.copyFrom ? document.getElementById(btn.dataset.copyFrom) : btn.previousElementSibling;
    const ok = await copyText(src.textContent);
    btn.textContent = ok ? 'Copiado ✓' : 'Falhou';
    btn.classList.toggle('done', ok);
    if (ok) toast('Copiado — agora é só colar ✦');
    setTimeout(() => { btn.textContent = 'Copiar'; btn.classList.remove('done'); }, 1600);
  });

  /* ------------------------------------------------------- guia visível */
  const guideEl = document.getElementById('guide');
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
  function codeLine(cmd) {
    const box = el('div', 'code-line');
    const code = document.createElement('code');
    code.textContent = cmd;
    const b = el('button', 'copy'); b.type = 'button'; b.textContent = 'Copiar';
    b.setAttribute('aria-label', 'Copiar comando');
    box.append(code, b);
    return box;
  }
  function renderGuide(os) {
    const g = GUIDES[os];
    guideEl.replaceChildren();
    guideEl.append(el('p', 'guide-intro', g.intro));
    const ol = el('ol', 'steps');
    for (const s of g.steps) {
      const li = document.createElement('li');
      li.append(el('h4', null, s.t));
      if (s.p) li.append(el('p', null, s.p));
      if (s.cmd) {
        if (s.shell) { const sh = el('span', 'shell'); sh.textContent = s.shell; li.append(sh); }
        li.append(codeLine(s.cmd));
      }
      if (s.hint) { const h = el('p', 'hint'); h.textContent = s.hint; li.append(h); }
      ol.append(li);
    }
    guideEl.append(ol);
    if (g.note) guideEl.append(el('div', 'note', `💡 ${g.note}`));
  }
  const osTabs = [...document.querySelectorAll('.platforms [data-os]')];
  function selectOs(os, focus) {
    for (const t of osTabs) {
      const on = t.dataset.os === os;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
    renderGuide(os);
    try { history.replaceState(null, '', `#instalar-${os}`); } catch {}
  }
  osTabs.forEach((t, i) => {
    t.addEventListener('click', () => selectOs(t.dataset.os));
    t.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) { e.preventDefault(); selectOs(osTabs[(i + d + osTabs.length) % osTabs.length].dataset.os, true); }
    });
  });
  function detectOs() {
    const fromHash = /^#instalar-(\w+)$/.exec(location.hash);
    if (fromHash && GUIDES[fromHash[1]]) return fromHash[1];
    const p = `${navigator.userAgentData?.platform || ''} ${navigator.platform || ''} ${navigator.userAgent}`.toLowerCase();
    if (p.includes('win')) return 'windows';
    if (p.includes('mac')) return 'mac';
    if (p.includes('linux') || p.includes('x11')) return 'linux';
    return 'windows';
  }
  const startOs = detectOs();
  for (const t of osTabs) { t.setAttribute('aria-selected', 'false'); t.tabIndex = -1; }
  osTabs.find((t) => t.dataset.os === startOs).setAttribute('aria-selected', 'true');
  osTabs.find((t) => t.dataset.os === startOs).tabIndex = 0;
  renderGuide(startOs);
  if (/^#instalar-/.test(location.hash)) document.getElementById('instalar').scrollIntoView();

  /* ------------------------------------------------------------ galeria */
  const SHOTS = {
    photos: ['ficheiros.casa/#/files/Fotografias', '<b>Ficheiros</b> · miniaturas, pré-visualização e arrastar para carregar. Tudo no navegador, sem apps.'],
    admin: ['ficheiros.casa/#/admin', '<b>Painel de comando</b> · quem está ligado, falhas de login, contas bloqueadas, IPs suspeitos e espaço em disco.'],
    users: ['ficheiros.casa/#/admin/users', '<b>Utilizadores</b> · filtros por estado, bloquear e desbloquear num clique, cada pessoa na sua pasta.'],
    'user-editor': ['ficheiros.casa/#/admin/users', '<b>Permissões e 2FA</b> · escolhe a pasta da pessoa numa árvore, o que pode fazer, e se a 2FA e a palavra-passe são geridas por ti.'],
    share: ['ficheiros.casa/s/…', '<b>Link público</b> · quem recebe o link transfere ficheiros ou a pasta inteira em ZIP, sem precisar de conta.'],
    login: ['ficheiros.casa', '<b>Entrada</b> · com bloqueio automático após falhas e verificação em dois passos.'],
  };
  const galImg = document.getElementById('gal-img');
  const galCap = document.getElementById('gal-cap');
  const galUrl = document.getElementById('gal-url');
  const galTabs = [...document.querySelectorAll('.gallery-tabs [data-shot]')];
  function showShot(id) {
    for (const t of galTabs) t.setAttribute('aria-selected', String(t.dataset.shot === id));
    galImg.src = `img/${id}.jpg`;
    galImg.alt = galCap.textContent = '';
    galCap.innerHTML = SHOTS[id][1];
    galImg.alt = galCap.textContent;
    galUrl.textContent = SHOTS[id][0];
  }
  galTabs.forEach((t) => t.addEventListener('click', () => showShot(t.dataset.shot)));
  for (const id of Object.keys(SHOTS)) { const i = new Image(); i.src = `img/${id}.jpg`; } // pré-carregar
  showShot('photos');

  const lb = document.getElementById('lightbox');
  document.getElementById('gal-zoom').addEventListener('click', () => {
    lb.querySelector('img').src = galImg.src;
    lb.querySelector('img').alt = galImg.alt;
    lb.showModal();
  });
  lb.addEventListener('click', (e) => { if (e.target === lb || e.target.closest('.lb-close')) lb.close(); });

  /* ------------------------------------------------------------ estrelas */
  const cv = document.getElementById('stars');
  const ctx = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let stars = [];
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    cv.style.width = innerWidth + 'px'; cv.style.height = innerHeight + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round((innerWidth * innerHeight) / 5200);
    stars = Array.from({ length: n }, () => ({ x: Math.random() * innerWidth, y: Math.random() * innerHeight, r: Math.random() * 1.2 + 0.2, p: Math.random() * Math.PI * 2, s: 0.4 + Math.random() * 1.2 }));
  }
  function draw(t) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const s of stars) {
      const a = still ? 0.7 : 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s.p + t / 1000 * s.s));
      ctx.globalAlpha = a;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
    }
    if (!still) requestAnimationFrame(draw);
  }
  addEventListener('resize', resize);
  resize();
  requestAnimationFrame(draw);
})();
