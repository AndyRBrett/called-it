import Capacitor
import WidgetKit

// The web app hands the widget your room on the next card (index.html, native
// block: _nativeRoomWidget). One method each way: `set` with the snapshot as
// JSON, `clear` when you sign out or leave your last room. The snapshot stays
// on this phone (RoomSnapshot).
@objc(RoomWidgetPlugin)
public class RoomWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RoomWidgetPlugin"
    public let jsName = "RoomWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    @objc func set(_ call: CAPPluginCall) {
        guard let json = call.getString("json"), let snapshot = RoomSnapshot.decode(Data(json.utf8)) else {
            call.reject("not a room snapshot")
            return
        }
        finish(call, saved: RoomSnapshot.save(snapshot))
    }

    @objc func clear(_ call: CAPPluginCall) {
        finish(call, saved: RoomSnapshot.save(nil))
    }

    private func finish(_ call: CAPPluginCall, saved: Bool) {
        if saved { WidgetCenter.shared.reloadTimelines(ofKind: RoomSnapshot.widgetKind) }
        call.resolve(["saved": saved])
    }
}

/// Capacitor's own view controller, plus the app's one local plugin (a plugin
/// that isn't a package has to be registered by hand).
class CalledItBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(RoomWidgetPlugin())
    }
}
