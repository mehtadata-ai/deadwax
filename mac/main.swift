// Deadwax for the Mac desktop: puts the turntable behind your icons on every screen, with a menu bar item.
import AppKit
import WebKit
import ServiceManagement

let port = 4747, base = "http://localhost:\(port)/"
let rooms = [("Skylight", "skylight"), ("Safelight", "safelight"), ("Backstage", "backstage"), ("Cyclorama", "cyclorama")]
let views = [("Wide", "wide"), ("Mid", "mid"), ("Close", "close"), ("Overhead", "top")]

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSMenuDelegate {
    var item: NSStatusItem!, server: Process?, walls: [NSWindow] = [], player: NSWindow?, settings: [String: Any] = [:]
    var shown: Bool { get { UserDefaults.standard.object(forKey: "wall") as? Bool ?? true } set { UserDefaults.standard.set(newValue, forKey: "wall") } }

    func applicationDidFinishLaunching(_ n: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = NSImage(systemSymbolName: "opticaldisc.fill", accessibilityDescription: "Deadwax")
        let m = NSMenu(); m.delegate = self; item.menu = m
        startServer(); layout()
        NotificationCenter.default.addObserver(self, selector: #selector(layout), name: NSApplication.didChangeScreenParametersNotification, object: nil)
    }
    func applicationWillTerminate(_ n: Notification) { server?.terminate() }

    // A login shell is used so that Node is found wherever it was installed (Homebrew, nvm, the installer).
    func startServer() {
        guard let js = Bundle.main.path(forResource: "server", ofType: "js") else { return }
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/zsh"); p.arguments = ["-ilc", "exec node \"$0\"", js]
        p.standardInput = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
        try? p.run(); server = p
    }
    func web(_ query: String, _ frame: NSRect) -> WKWebView {
        let w = WKWebView(frame: frame); w.navigationDelegate = self; w.autoresizingMask = [.width, .height]
        w.load(URLRequest(url: URL(string: base + query)!)); return w
    }
    // The helper needs a moment to start, so keep trying.
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        let q = w.window === player ? "" : "?wallpaper"
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak w] in w?.load(URLRequest(url: URL(string: base + q)!)) }
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }

    @objc func layout() {
        walls.forEach { $0.orderOut(nil) }; walls = []; guard shown else { return }
        for s in NSScreen.screens {
            let w = NSWindow(contentRect: s.frame, styleMask: .borderless, backing: .buffered, defer: false)
            w.isReleasedWhenClosed = false; w.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)))
            w.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]; w.ignoresMouseEvents = true; w.backgroundColor = .black
            w.contentView = web("?wallpaper", NSRect(origin: .zero, size: s.frame.size)); w.setFrame(s.frame, display: true); w.orderFront(nil); walls.append(w)
        }
    }
    func menuNeedsUpdate(_ m: NSMenu) {
        if let d = try? Data(contentsOf: URL(string: base + "settings")!), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] { settings = j }
        m.removeAllItems()
        func add(_ t: String, _ a: Selector, _ on: Bool = false, _ o: Any? = nil, to: NSMenu? = nil) { let i = NSMenuItem(title: t, action: a, keyEquivalent: ""); i.target = self; i.state = on ? .on : .off; i.representedObject = o; (to ?? m).addItem(i) }
        add("Open player and settings…", #selector(openPlayer)); m.addItem(.separator())
        add("Play or pause", #selector(cmd(_:)), false, "toggle"); add("Next", #selector(cmd(_:)), false, "next"); add("Previous", #selector(cmd(_:)), false, "prev"); m.addItem(.separator())
        for (t, key, list) in [("Room", "room", rooms), ("Camera", "view", views)] {
            let i = NSMenuItem(title: t, action: nil, keyEquivalent: ""), sub = NSMenu(); for (n, v) in list { add(n, #selector(pick(_:)), settings[key] as? String == v, [key: v], to: sub) }; i.submenu = sub; m.addItem(i)
        }
        m.addItem(.separator()); add("Show on desktop", #selector(toggleWall), shown); add("Open at login", #selector(login), SMAppService.mainApp.status == .enabled)
        m.addItem(.separator()); add("Quit Deadwax", #selector(quit))
    }
    func post(_ path: String, _ body: [String: String]) {
        var r = URLRequest(url: URL(string: base + path)!); r.httpMethod = "POST"; r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = try? JSONSerialization.data(withJSONObject: body); URLSession.shared.dataTask(with: r).resume()
    }
    @objc func cmd(_ s: NSMenuItem) { post("command", ["do": s.representedObject as! String]) }
    @objc func pick(_ s: NSMenuItem) { post("settings", s.representedObject as! [String: String]) }
    @objc func toggleWall() { shown.toggle(); layout() }
    @objc func login() { if SMAppService.mainApp.status == .enabled { try? SMAppService.mainApp.unregister() } else { try? SMAppService.mainApp.register() } }
    @objc func quit() { NSApp.terminate(nil) }
    @objc func openPlayer() {
        if player == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 740), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
            w.title = "Deadwax"; w.isReleasedWhenClosed = false; w.center(); w.contentView = web("", w.contentLayoutRect); player = w
        }
        NSApp.activate(ignoringOtherApps: true); player?.makeKeyAndOrderFront(nil)
    }
}
let app = NSApplication.shared, delegate = App(); app.delegate = delegate; app.setActivationPolicy(.accessory); app.run()
