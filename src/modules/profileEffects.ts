import { refreshLabelOverlayAllWindows } from "../labels/labelOverlay";
import { refreshCaseDecisionTypeRow } from "./caseDecisionType";
import { registerChildCreationMenu } from "./childCreationMenu";
import { refreshItemListGroupingAllWindows } from "./itemListGrouping";
import { refreshParentInfoRow } from "./parentInfoRow";
import { refreshParentUriChildSync } from "./parentUriChildSync";

function isPluginStopped() {
  try {
    return typeof addon !== "undefined" && addon?.data?.alive === false;
  } catch (_error) {
    return false;
  }
}

export function refreshProfileEffects() {
  // A profile switch or import finishes asynchronously; if the plugin was
  // shut down meanwhile, nothing may be registered again.
  if (isPluginStopped()) {
    return;
  }
  refreshParentUriChildSync();
  registerChildCreationMenu();
  refreshLabelOverlayAllWindows();
  refreshItemListGroupingAllWindows();
  refreshCaseDecisionTypeRow();
  refreshParentInfoRow();
}
