// Значок Meeting Copilot в строке меню Mac: показывает, жив ли локальный сервер и слушает ли звонок,
// даёт перезапустить, остановить и запустить его. Сервер держит launchd (local.meeting-copilot.server).
// Сборка и установка — tray/install.sh.
import AppKit

// Язык меню — язык системы: русский или английский.
let RU = Locale.preferredLanguages.first?.lowercased().hasPrefix("ru") ?? false
func L(_ ru: String, _ en: String) -> String { RU ? ru : en }

let serverLabel = "local.meeting-copilot.server"
let uid = getuid()
let serverPlist = NSHomeDirectory() + "/Library/LaunchAgents/\(serverLabel).plist"
let root = ProcessInfo.processInfo.environment["COPILOT_ROOT"] ?? (NSHomeDirectory() + "/projects/meeting-copilot")
let healthURL = URL(string: "http://127.0.0.1:8787/health")!

struct Health: Decodable {
    let ok: Bool
    let listening: Bool?
    let deepgram: Bool?
    let typesafe: Bool?
}

enum ServerState {
    case listening, running(Health), starting, stopped

    var dot: NSColor {
        switch self {
        case .listening: return .systemOrange
        case .running: return .systemGreen
        case .starting: return .systemYellow
        case .stopped: return .systemRed
        }
    }

    var text: String {
        switch self {
        case .listening: return L("Слушает звонок", "Listening to a call")
        case .running(let h):
            let dg = h.deepgram == true ? "Deepgram ✓" : L("нет ключа Deepgram", "no Deepgram key")
            let ts = h.typesafe == true ? "Jev ✓" : L("судья Haiku", "Haiku judge")
            return L("Работает", "Running") + " · \(dg) · \(ts)"
        case .starting: return L("Запускается или упал — см. журнал", "Starting or crashed — see the log")
        case .stopped: return L("Остановлен", "Stopped")
        }
    }
}

@discardableResult
func launchctl(_ args: [String]) -> Int32 {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    p.arguments = args
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    try? p.run()
    p.waitUntilExit()
    return p.terminationStatus
}

func serverLoaded() -> Bool { launchctl(["print", "gui/\(uid)/\(serverLabel)"]) == 0 }

final class TrayApp: NSObject, NSApplicationDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let statusLine = NSMenuItem(title: "…", action: nil, keyEquivalent: "")
    let startItem = NSMenuItem(title: L("Запустить сервер", "Start server"), action: #selector(start), keyEquivalent: "")
    let stopItem = NSMenuItem(title: L("Остановить сервер", "Stop server"), action: #selector(stop), keyEquivalent: "")
    let restartItem = NSMenuItem(title: L("Перезапустить сервер", "Restart server"), action: #selector(restart), keyEquivalent: "r")
    var timer: Timer?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        menu.autoenablesItems = false
        statusLine.isEnabled = false
        menu.addItem(statusLine)
        menu.addItem(.separator())
        for i in [restartItem, stopItem, startItem] {
            i.target = self
            menu.addItem(i)
        }
        menu.addItem(.separator())
        menu.addItem(action(L("Новая встреча", "New meeting"), #selector(newMeeting), "n"))
        menu.addItem(action(L("Открыть панель", "Open panel"), #selector(openPanel), "p"))
        menu.addItem(action(L("Стенограммы", "Transcripts"), #selector(openTranscripts), "t"))
        menu.addItem(action(L("Журнал сервера", "Server log"), #selector(openLog), "l"))
        menu.addItem(.separator())
        menu.addItem(action(L("Убрать значок", "Quit icon"), #selector(quit), "q"))
        item.menu = menu
        render(.starting)
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.refresh() }
    }

    func action(_ title: String, _ sel: Selector, _ key: String) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: sel, keyEquivalent: key)
        i.target = self
        return i
    }

    func refresh() {
        var req = URLRequest(url: healthURL)
        req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: req) { data, _, _ in
            let health = data.flatMap { try? JSONDecoder().decode(Health.self, from: $0) }
            let loaded = health == nil ? serverLoaded() : true
            let state: ServerState
            if let h = health, h.ok { state = h.listening == true ? .listening : .running(h) }
            else { state = loaded ? .starting : .stopped }
            DispatchQueue.main.async { self.render(state) }
        }.resume()
    }

    // Значок всегда один — «волна» с цветной точкой в углу. Не микрофон: пока идёт звонок, macOS рядом
    // показывает свой индикатор микрофона — два микрофона путали. Без текста — узкий, чтобы на Mac
    // с вырезом системные индикаторы не вытесняли его из строки меню.
    func icon(_ dot: NSColor) -> NSImage {
        let size = NSSize(width: 20, height: 16)
        return NSImage(size: size, flipped: false) { rect in
            let cfg = NSImage.SymbolConfiguration(pointSize: 13, weight: .regular)
            if let wave = NSImage(systemSymbolName: "waveform", accessibilityDescription: nil)?.withSymbolConfiguration(cfg) {
                // Цвет текста строки меню (светлая и тёмная тема) — рисуем форму и заливаем её.
                let tinted = NSImage(size: wave.size, flipped: false) { r in
                    wave.draw(in: r)
                    NSColor.labelColor.set()
                    r.fill(using: .sourceAtop)
                    return true
                }
                tinted.draw(in: NSRect(x: 0, y: (rect.height - wave.size.height) / 2, width: wave.size.width, height: wave.size.height))
            }
            let d: CGFloat = 7
            let dotRect = NSRect(x: rect.width - d, y: 0, width: d, height: d)
            NSColor.windowBackgroundColor.withAlphaComponent(0.9).setFill()
            NSBezierPath(ovalIn: dotRect.insetBy(dx: -1, dy: -1)).fill()
            dot.setFill()
            NSBezierPath(ovalIn: dotRect).fill()
            return true
        }
    }

    func render(_ state: ServerState) {
        guard let button = item.button else { return }
        button.image = icon(state.dot)
        button.image?.accessibilityDescription = "Meeting Copilot — \(state.text)"
        button.imagePosition = .imageOnly
        button.title = ""
        button.toolTip = "Meeting Copilot — \(state.text)"
        statusLine.title = state.text
        let stopped = { if case .stopped = state { return true } else { return false } }()
        startItem.isEnabled = stopped
        stopItem.isEnabled = !stopped
        restartItem.isEnabled = !stopped
    }

    @objc func start() {
        launchctl(["bootstrap", "gui/\(uid)", serverPlist])
        render(.starting)
    }

    @objc func stop() {
        launchctl(["bootout", "gui/\(uid)/\(serverLabel)"])
        render(.stopped)
    }

    @objc func restart() {
        if serverLoaded() { launchctl(["kickstart", "-k", "gui/\(uid)/\(serverLabel)"]) }
        else { launchctl(["bootstrap", "gui/\(uid)", serverPlist]) }
        render(.starting)
    }

    // Новая стенограмма, чистый контекст судьи и агента — для следующей встречи.
    @objc func newMeeting() {
        var req = URLRequest(url: URL(string: "http://127.0.0.1:8787/new-meeting")!)
        req.httpMethod = "POST"
        req.timeoutInterval = 2
        URLSession.shared.dataTask(with: req) { _, resp, _ in
            let ok = (resp as? HTTPURLResponse)?.statusCode == 204
            DispatchQueue.main.async { self.statusLine.title = ok ? L("Новая встреча начата", "New meeting started") : L("Сервер не ответил", "Server did not respond") }
        }.resume()
    }

    @objc func openPanel() { NSWorkspace.shared.open(URL(string: "http://127.0.0.1:8787/panel")!) }
    @objc func openTranscripts() { NSWorkspace.shared.open(URL(fileURLWithPath: root + "/transcripts")) }
    @objc func openLog() { NSWorkspace.shared.open(URL(fileURLWithPath: root + "/out/server.log")) }
    @objc func quit() { NSApp.terminate(nil) }
}

let app = NSApplication.shared
let delegate = TrayApp()
app.delegate = delegate
app.setActivationPolicy(.accessory) // без значка в Dock
app.run()
