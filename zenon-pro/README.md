# Zenón Conection Pro

Cliente **SSH / Telnet / Serie** y toolkit de ingeniería de redes con estética *touring*, empaquetado como aplicación nativa de Windows (Electron). Equivalente funcional a SecureCRT / MobaXterm / Termius, con los módulos que añadimos: plantillas de router, recuperación de contraseñas, escaneo IP, análisis WiFi, enlaces inalámbricos, panel de enlaces y personalización.

---

## 🔑 Por qué una app nativa (y no sólo el HTML)

Un archivo HTML en el navegador vive en un *sandbox*: no puede abrir sockets TCP (SSH/Telnet), ni leer puertos serie libremente, ni hacer un barrido ICMP, ni consultar el WiFi. Al empaquetarlo con **Electron**, el mismo interfaz gana un backend con acceso real al sistema. Por eso esta versión **sí** hace:

| Módulo | HTML en navegador | App nativa (este proyecto) |
|---|---|---|
| Consola Serie (COM) | Web Serial (limitado) | **serialport** nativo |
| Telnet | sólo vía proxy externo | **nativo** (socket TCP) |
| SSH | no | **nativo** (ssh2, con terminal xterm) |
| Escaneo de segmento IP | simulado | **barrido ICMP real + ARP** |
| Ping | simulado | **ping real del SO** |
| Análisis WiFi | simulado | **real** (`netsh wlan` / `nmcli`) |
| Ethernet / Firewall | sólo genera comandos | **genera y ejecuta** (con UAC) |

### Novedades v1.1
- **Gestor de sesiones (Session Manager):** perfiles guardados (SSH/Telnet/Serie) en el panel izquierdo, con conectar/editar/eliminar. Opción de recordar contraseña (se guarda localmente).
- **Pestañas múltiples:** abre varias sesiones a la vez y cámbialas con un clic; conexión rápida desde la barra superior.
- **SFTP integrado:** sobre cualquier sesión SSH, navega el sistema de archivos remoto, **descarga, sube, crea carpetas y elimina** (botón 📁 SFTP).

---

## 🖥️ Requisitos

- **Windows 10/11** (64 bits) para generar y usar el `.exe`.
- **Node.js LTS** (18, 20 o 22) para compilar: https://nodejs.org

## 🚀 Compilar el instalador `.exe` (la forma fácil)

1. Descomprime este proyecto en una carpeta.
2. Haz **doble clic en `build.bat`**.
3. Espera a que termine. Los ejecutables quedan en la carpeta **`dist\`**:
   - `ZenonConectionPro-Setup-1.0.0.exe` → **instalador** (crea accesos directos).
   - `ZenonConectionPro-Portable-1.0.0.exe` → **portable** (se ejecuta sin instalar).

### Alternativa por línea de comandos
```bash
npm install
npm run dist          # instalador + portable
# o por separado:
npm run dist:installer
npm run dist:portable
npm start             # ejecutar en modo desarrollo, sin compilar
```

## ☁️ ¿No tienes entorno de desarrollo? Compílalo en la nube

Este repo incluye un flujo de **GitHub Actions** (`.github/workflows/build.yml`):

1. Sube el proyecto a un repositorio de GitHub.
2. Ve a la pestaña **Actions** → ejecuta *“Compilar Zenón Conection Pro”* (o se lanza solo al hacer push).
3. Descarga el `.exe` desde **Artifacts** del último run. GitHub lo compila en una máquina Windows por ti.

---

## 🧩 Estructura

```
zenon-pro/
├─ main.js               Proceso principal: SSH, Telnet, Serie, escaneo, ping, WiFi, exec
├─ preload.js            Puente seguro (contextBridge → window.zenon)
├─ renderer/
│  ├─ index.html         Interfaz completa del toolkit
│  └─ electron-bridge.js Conecta la UI con el backend real + terminal xterm.js
├─ assets/icon.ico       Icono de la app
├─ build.bat             Compilación de un clic
├─ .github/workflows/    CI para generar el .exe en la nube
└─ package.json          Dependencias y configuración de electron-builder
```

---

## 🔐 Seguridad y uso responsable

- **Aislamiento:** el renderer corre con `contextIsolation` y sin `nodeIntegration`; sólo accede a las funciones expuestas por `preload.js`.
- **Acciones del sistema** (reglas de Firewall, cambio de negociación Ethernet) **siempre piden confirmación** y se ejecutan con elevación (UAC) de Windows.
- **Recuperación de contraseñas:** cubre procedimientos oficiales del fabricante (acceso físico por consola) y el decodificador Cisco *type 7* para tus propias configuraciones. Úsalo únicamente en equipos que administras o con autorización expresa del propietario.

## 📜 Licencia
MIT. Sin garantía. Verifica toda configuración antes de aplicarla en producción.
