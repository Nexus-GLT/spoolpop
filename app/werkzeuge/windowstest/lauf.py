"""Startet Spoolpop ohne Installation und führt ein Testskript darin aus. Braucht nur Python.

    py lauf.py <skript.js> [argumente ...]      Umgebung: PLATZ=0..9 (eigenes Profil), GRENZE=Sekunden,
                                            WEB=Adresse (Web-Fassung mit CHROMIUM statt spoolpop.exe)

Gesteuert wird über die Fernsteuer-Schnittstelle von WebView2, nur auf 127.0.0.1. Befehle, die nach Dokumente schreiben,
Bambu Studio starten oder Windows-Fenster öffnen würden, fängt vorspann.js ab.
"""
import base64, json, os, pathlib, secrets, socket, struct, subprocess, sys, time, urllib.request

hier = pathlib.Path(__file__).resolve().parent
erg = hier / "ergebnis"
(erg / "bilder").mkdir(parents=True, exist_ok=True)
(erg / "gespeichert").mkdir(exist_ok=True)
PLATZ = int(os.environ.get("PLATZ", 0))
PORT = 9340 + PLATZ
WEB = os.environ.get("WEB")
sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)


class Draht:
    """Kleinster WebSocket-Anschluss (RFC 6455), nur Text, nur zum eigenen Rechner"""

    def __init__(self, url):
        ort, pfad = url.removeprefix("ws://").split("/", 1)
        name, port = ort.split(":")
        self.s = socket.create_connection((name, int(port)), timeout=30)
        schl = base64.b64encode(secrets.token_bytes(16)).decode()
        self.s.sendall(f"GET /{pfad} HTTP/1.1\r\nHost: {ort}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {schl}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
        k = b""
        while b"\r\n\r\n" not in k:
            k += self.s.recv(1)
        assert b" 101 " in k.split(b"\r\n")[0], k
        self.nr, self.antworten, self.ereignisse = 0, {}, []

    def _genau(self, n):
        t = bytearray()
        while len(t) < n:
            x = self.s.recv(min(1 << 20, n - len(t)))
            if not x:
                raise ConnectionError("Verbindung zu Spoolpop weg")
            t += x
        return bytes(t)

    def _lesen(self):
        ganz = b""
        while True:
            a, b = self._genau(2)
            n = b & 127
            n = struct.unpack(">H", self._genau(2))[0] if n == 126 else struct.unpack(">Q", self._genau(8))[0] if n == 127 else n
            t = self._genau(n)
            if a & 15 == 8:
                raise ConnectionError("Spoolpop hat die Verbindung beendet")
            if a & 15 in (9, 10):
                continue
            ganz += t
            if a & 128:
                return json.loads(ganz)

    def senden(self, was, **p):
        self.nr += 1
        t = json.dumps({"id": self.nr, "method": was, "params": p}).encode()
        m = secrets.token_bytes(4)
        kopf = bytes([129]) + (bytes([128 | len(t)]) if len(t) < 126 else bytes([254]) + struct.pack(">H", len(t)) if len(t) < 65536 else bytes([255]) + struct.pack(">Q", len(t)))
        lang = (m * (len(t) // 4 + 1))[: len(t)]
        self.s.sendall(kopf + m + (int.from_bytes(t, "big") ^ int.from_bytes(lang, "big")).to_bytes(len(t), "big"))
        return self.nr

    def eins(self, warten):
        self.s.settimeout(max(0.01, warten))
        try:
            erst = self.s.recv(1, socket.MSG_PEEK)
        except (TimeoutError, BlockingIOError):
            return False
        if not erst:
            raise ConnectionError("Verbindung zu Spoolpop weg")
        self.s.settimeout(60)
        d = self._lesen()
        if "id" in d:
            self.antworten[d["id"]] = d
        else:
            self.ereignisse.append(d)
        return True

    def tun(self, was, grenze=60, **p):
        nr, ende = self.senden(was, **p), time.time() + grenze
        while nr not in self.antworten:
            if time.time() > ende:
                raise TimeoutError(f"keine Antwort auf {was}")
            self.eins(0.5)
        d = self.antworten.pop(nr)
        if "error" in d:
            raise RuntimeError(f"{was}: {d['error'].get('message')}")
        return d["result"]


def speicher(pid):
    if os.name != "nt":
        return None
    ps = f"$a=Get-CimInstance Win32_Process|Select ProcessId,ParentProcessId,PrivatePageCount;$i=@({pid});do{{$n=$i.Count;$i=@($i+($a|?{{$i -contains $_.ParentProcessId}}|%{{$_.ProcessId}})|Select -Unique)}}while($i.Count -gt $n);$k=($a|?{{$_.ProcessId -eq {pid}}}|Measure PrivatePageCount -Sum).Sum;$g=($a|?{{$i -contains $_.ProcessId}}|Measure PrivatePageCount -Sum).Sum;\"$([math]::Round($k/1MB)) $([math]::Round($g/1MB))\""
    r = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout.split()
    return {"kern": int(r[0]), "gesamt": int(r[1])} if len(r) == 2 else None


def beenden(proz):
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(proz.pid), "/T", "/F"], capture_output=True)
    else:
        proz.kill()
    try:
        proz.wait(10)
    except subprocess.TimeoutExpired:
        pass


def einmal(skript, args, optionen):
    """Ein Programmstart. Gibt (Ergebnis, Neustart-Argumente) zurück."""
    t0 = time.time()
    profil = hier / "profil" / str(PLATZ)
    log = open(erg / f"programm-{PLATZ}.log", "ab")
    schalter = f"--remote-debugging-port={PORT} --mute-audio --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --disable-features=CalculateNativeWinOcclusion,msWebOOUI,msPdfOOUI,msSmartScreenProtection"
    if WEB:
        proz = subprocess.Popen([os.environ.get("CHROMIUM", "chromium"), "--headless=new", "--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", f"--user-data-dir={profil}", "--window-size=1440,900", *schalter.split(), WEB], stdout=log, stderr=log)
    else:
        proz = subprocess.Popen([str(hier / "spoolpop.exe")], cwd=hier, stdout=log, stderr=log, env={**os.environ, "WEBVIEW2_USER_DATA_FOLDER": str(profil), "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": schalter})
    try:
        ohne = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        while True:
            try:
                seiten = [s for s in json.load(ohne.open(f"http://127.0.0.1:{PORT}/json", timeout=2)) if s["type"] == "page" and "webSocketDebuggerUrl" in s]
                if seiten:
                    break
            except OSError:
                pass
            if proz.poll() is not None or time.time() - t0 > 60:
                raise RuntimeError(f"Spoolpop ist nicht erreichbar (beendet: {proz.poll()})")
            time.sleep(0.2)
        d = Draht(seiten[0]["webSocketDebuggerUrl"])
        d.tun("Page.enable"); d.tun("Runtime.enable")

        def js(a):
            r = d.tun("Runtime.evaluate", expression=a, returnByValue=True, awaitPromise=True)
            if "exceptionDetails" in r:
                raise RuntimeError(r["exceptionDetails"].get("exception", {}).get("description", "Fehler im Skript"))
            return r["result"].get("value")

        def bereit():
            ende = time.time() + 60
            while not js("!!window.__farbWerkstatt && document.readyState === 'complete'"):
                if time.time() > ende:
                    raise RuntimeError("Oberfläche kommt nicht")
                time.sleep(0.1)

        bereit()
        start = round((time.time() - t0) * 1000)
        o = {"ordner": str(hier), "ergebnis": str(erg), "trenner": os.sep, "web": bool(WEB), "args": args, "start": start,
             "modelle": sorted(f.name for f in (hier / "modelle").glob("*.stl")), "platz": PLATZ, **optionen}
        d.tun("Runtime.addBinding", name="__wirt")
        d.tun("Page.addScriptToEvaluateOnNewDocument", source=f"window.__o = {json.dumps(o)};\n" + (hier / "vorspann.js").read_text("utf-8"))
        js(f"localStorage.clear(); for (const [k, v] of Object.entries({json.dumps(optionen.get('merken', {}))})) localStorage.setItem(k, v)")
        d.tun("Page.reload"); time.sleep(1); bereit(); time.sleep(0.8)
        if not js("Array.isArray(window.__abgefangen)"):
            raise RuntimeError("Das Abfangen greift nicht, Abbruch zum Schutz von Dokumente\\Spoolpop")
        d.ereignisse.clear()
        code = (hier / skript).read_text("utf-8")
        d.tun("Runtime.evaluate", expression=f"(async () => {{ try {{ {code}\n;__wirtRuf('ende', null); }} catch (e) {{ __wirtRuf('ende', 'ABBRUCH ' + (e.stack || e.message || e)); }} }})(); 0")
        grenze, letzte = time.time() + float(os.environ.get("GRENZE", 3600)), "Start"
        zuletzt = time.time()
        while True:
            if not d.eins(1):
                if proz.poll() is not None:
                    raise RuntimeError(f"PROGRAMM WEG (Code {proz.returncode}) bei: {letzte}")
                if time.time() - zuletzt > float(os.environ.get("STILLE", 900)):
                    raise RuntimeError(f"HÄNGT bei: {letzte}")
                if time.time() > grenze:
                    raise RuntimeError(f"Zeit um bei: {letzte}")
            d.antworten.clear()
            while d.ereignisse:
                e = d.ereignisse.pop(0)
                if e["method"] == "Inspector.targetCrashed":
                    raise RuntimeError(f"ANSICHT ABGESTÜRZT bei: {letzte}")
                if e["method"] != "Runtime.bindingCalled":
                    continue
                zuletzt = time.time()
                r = json.loads(e["params"]["payload"]); art, w, antwort = r["art"], r.get("w"), None
                try:
                    if art == "sag": print(w)
                    elif art == "stand": letzte = w
                    elif art == "ende":
                        if w: print(w)
                        return None
                    elif art == "neustart": return w
                    elif art == "maus": d.tun("Input.dispatchMouseEvent", 600, **w)
                    elif art == "taste": d.tun("Input.dispatchKeyEvent", 600, **w)
                    elif art == "text": d.tun("Input.insertText", text=w)
                    elif art == "bild": (erg / "bilder" / f"{w}.png").write_bytes(base64.b64decode(d.tun("Page.captureScreenshot", 60, format="png")["data"]))
                    elif art == "groesse": antwort = (os.path.getsize(w) if os.path.exists(w) else None)
                    elif art == "speicher": antwort = speicher(proz.pid)
                    elif art == "fenster": d.tun("Emulation.setDeviceMetricsOverride", width=w[0], height=w[1], deviceScaleFactor=0, mobile=False)
                except (RuntimeError, TimeoutError, OSError) as f:
                    if proz.poll() is not None: raise RuntimeError(f"PROGRAMM WEG (Code {proz.returncode}) bei: {letzte}")
                    print(f"  ({art} ging nicht: {f})")
                if r.get("nr"):
                    d.senden("Runtime.evaluate", expression=f"__wirtAntwort({r['nr']}, {json.dumps(antwort)})")
    finally:
        beenden(proz); log.close(); time.sleep(0.5)


if __name__ == "__main__":
    skript, args = sys.argv[1], sys.argv[2:]
    optionen = {"merken": {"fw-check": os.environ.get("CHECK", "1")}}
    while args is not None:
        try:
            args = einmal(skript, args, optionen)
            if args is not None: print("Neustart", args)
        except (RuntimeError, ConnectionError, TimeoutError) as e:
            print("ABBRUCH", e); sys.exit(1)
