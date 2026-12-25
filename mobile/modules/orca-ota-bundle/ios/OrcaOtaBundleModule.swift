import ExpoModulesCore
import Foundation

public final class OrcaOtaBundleModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OrcaOtaBundle")

    Function("getActiveInfo") { () -> [String: Any] in
      return OrcaOtaBundleStore.activeInfo()
    }

    Function("stageBundle") { (activeJson: String) in
      try OrcaOtaBundleStore.stageBundle(activeJson)
    }

    Function("clearActiveBundle") {
      OrcaOtaBundleStore.clearActive()
    }

    Function("markBootHealthy") {
      OrcaOtaBundleStore.markBootHealthy()
    }

    Function("reloadApp") { () -> [String: Any] in
      return ["reloaded": false]
    }
  }
}
