# ✦ ShareNOUVA

**Os teus ficheiros, a brilhar em rede.** Partilha de ficheiros bonita e segura para correres em casa ou na empresa: 2FA, gestão de utilizadores e permissões, links públicos, ZIPs sem limite e retomáveis. Um único container, sem dependências.

**🌐 Apresentação e guia de instalação passo a passo: https://diogocarril16.github.io/ShareNOUVA/**

![ShareNOUVA — vista de ficheiros](docs/img/files.jpg)

## Instalar em 2 minutos

Com Docker (Windows, macOS ou Linux):

```bash
mkdir sharenouva && cd sharenouva
curl -fsSLO https://raw.githubusercontent.com/diogocarril16/sharenouva/main/docker-compose.yml
docker compose up -d
docker compose logs sharenouva   # palavra-passe inicial do admin
```

Abre `http://localhost:8080`. Ou num só comando:

```bash
docker run -d --name sharenouva -p 8080:8080 -v sharenouva-data:/data -v sharenouva-files:/srv/files --restart unless-stopped ghcr.io/diogocarril16/sharenouva:latest
```

Guias para Docker Desktop, Podman, NAS (Synology, UGREEN, QNAP, Unraid, Portainer), VM, Kubernetes e HTTPS na [página do projeto](https://diogocarril16.github.io/ShareNOUVA/#instalar). A imagem `ghcr.io/diogocarril16/sharenouva` existe para amd64 e arm64.

## Sem Docker

Não tem dependências: só precisa de **Node.js 22.13 ou mais recente** (inclui SQLite).

```bash
git clone https://github.com/diogocarril16/sharenouva.git && cd sharenouva
npm start
```

Abre `http://localhost:8080`, ou `http://<ip-do-pc>:8080` noutros dispositivos da rede.

No primeiro arranque é criada a conta `admin` com uma palavra-passe aleatória. Essa palavra-passe
aparece na consola e fica guardada em `data/initial-admin-password.txt`. O ficheiro é apagado
depois de a mudares, e a troca é obrigatória no primeiro login.

## Configuração (variáveis de ambiente)

| Variável | Predefinição | O que faz |
|---|---|---|
| `SN_PORT` | `8080` | Porta |
| `SN_HOST` | `0.0.0.0` | Interface (usa `127.0.0.1` para acesso só local) |
| `SN_ROOT` | `data/files` | Pasta partilhada (por ex. `D:\Partilha`) |
| `SN_DATA` | `data` | Base de dados, chave secreta |
| `SN_TLS_CERT` / `SN_TLS_KEY` | — | Ativa HTTPS diretamente |
| `SN_TRUST_PROXY` | — | Atrás de um reverse proxy: IP(s) do proxy separados por vírgulas (recomendado), ou `1` para confiar em qualquer um |
| `SN_ADMIN_USER` | `admin` | Nome da conta de administrador criada no primeiro arranque |
| `SN_INSTANCE_NAME` | `ShareNOUVA` | Nome mostrado na interface |
| `SN_ADMIN_PASSWORD` | — | Palavra-passe do admin no primeiro arranque |

```powershell
$env:SN_ROOT = "D:\Partilha"; npm start
```

## Segurança

- Palavras-passe guardadas com **scrypt** (N=32768). O tempo de resposta é igual quer o utilizador exista quer não.
- **2FA TOTP**, compatível com Google Authenticator, Aegis, Bitwarden e outras apps. O segredo fica cifrado em AES-256-GCM e cada código só pode ser usado uma vez.
- **Bloqueio automático** da conta após N falhas. Há também **limite de tentativas por IP** e **ban de IPs**.
- Sessões guardadas no servidor, com cookie `HttpOnly` + `SameSite=Strict`, **token CSRF** e verificação de `Origin`. Têm expiração absoluta e por inatividade.
- Cada utilizador fica **preso à sua pasta**. Caminhos com `..` e symlinks que apontam para fora da pasta são rejeitados.
- 7 **permissões por utilizador**: transferir, carregar, criar, mover, eliminar, partilhar e editar.
- Ficheiros servidos com `CSP: sandbox` e `nosniff`, para que SVG/HTML carregados não executem scripts. A app tem CSP restritiva, HSTS quando usa HTTPS e anti-clickjacking.
- **Links públicos** com palavra-passe, prazo de validade e número máximo de transferências. Deixam de funcionar se o dono for bloqueado.
- **Auditoria** completa: logins, falhas, ficheiros, partilhas e ações de administração.

## Administração

- **Painel de comando**: transferências em direto (quem, o quê, velocidade e quanto falta), sessões, falhas nas últimas 24h, espaço em cada disco, com aviso quando está quase cheio, e contas que precisam de atenção.
- **Utilizadores**: criar e editar contas, presets de permissões, pasta raiz, limite de espaço, bloquear (com motivo e duração), destrancar, terminar sessões, repor a 2FA, redefinir a palavra-passe e eliminar.
- **Sessões ativas**: ver quem está ligado (e a transferir) e terminar qualquer sessão, com a opção de bloquear também o IP durante algum tempo, seja qual for a conta. Só os administradores terminam sessões.
- **Auditoria**: filtros por segurança, entradas, ficheiros, links e administração.
- **Definições**: política de bloqueio, palavras-passe, 2FA obrigatória para admins, duração das sessões, limite de upload, links públicos e bans de IP.

## Atalhos

`Ctrl+A` seleciona tudo · `Del` elimina · `F2` muda o nome · `Enter` abre · `Backspace` sobe uma pasta · `Esc` limpa a seleção · `Ctrl+S` guarda no editor.
Arrasta ficheiros ou pastas do computador para os carregar. Arrasta itens para cima de uma pasta, ou para o caminho no topo, para os mover.

Os envios vão aos bocados e **retomam sozinhos** se a rede falhar ou o servidor reiniciar. Se fechares a página a meio,
volta a escolher o mesmo ficheiro na mesma pasta e continua de onde ficou. O que ninguém retomar é apagado ao fim de 7 dias.

## Se perderes o acesso

```bash
docker exec sharenouva node cli.js contas
docker exec sharenouva node cli.js repor-palavra-passe admin
docker exec sharenouva node cli.js repor-2fa admin
```

## Reciclagem e cópias de segurança

O que eliminares fica 30 dias na **Reciclagem** (muda em Definições). Está numa pasta escondida, `.sharenouva-lixo`, no
mesmo disco dos ficheiros.

As contas, permissões e definições são copiadas uma vez por dia para `/data/backups` (guarda as últimas 14). Para as pôr
noutro disco, define `SN_BACKUP_DIR`. As cópias **não incluem os ficheiros partilhados**. Para repor uma: para o
container, apaga `sharenouva.db-wal` e `sharenouva.db-shm` em `/data`, copia o ficheiro escolhido para `sharenouva.db` e
o `secret.key` que está ao lado dele, e volta a arrancar.

## Atualizar

No painel de administração, carrega em **Atualizar**. O ShareNOUVA descarrega a versão nova das Releases do GitHub,
confere a assinatura, espera que as transferências acabem e reinicia sozinho. Se a versão nova não arrancar, volta à
anterior. Não precisa de acesso ao Docker. A procura automática (de 6 em 6 horas) desliga-se em Definições.

Publicar uma versão: muda `version` no `package.json`, corre `node tools/release.mjs build` e cria uma Release `vX.Y.Z`
com os dois ficheiros de `dist/`. A chave de assinatura fica só no PC de quem publica.
Para ter uma cópia protegida por palavra-passe (por exemplo, numa pen): `node tools/release.mjs export <ficheiro>`.
Noutro PC, `node tools/release.mjs import <ficheiro>` repõe-a.

## Licença

[MIT](LICENSE)
