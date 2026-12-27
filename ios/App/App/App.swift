import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                .ignoresSafeArea()
                // The app switcher keeps a picture of the app. It must not show balances or names.
                .overlay {
                    if phase != .active {
                        Color("LaunchBackground").ignoresSafeArea().overlay(Image("Splash"))
                    }
                }
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
