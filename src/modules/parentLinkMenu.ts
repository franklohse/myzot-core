import { getString } from "../utils/locale";
import { getRelationRuleForChildItem } from "./parentUriRules";
import {
  checkParentCandidate,
  countParentLines,
  getLinkedParent,
  hasParentLine,
  isLinkableChild,
  linkChildToParent,
  unlinkChildFromParent,
  type ParentLinkFailure,
} from "./parentLinkActions";
import {
  getContextLibraryView,
  getElementWindow,
  getViewSelectedItems,
  isViewLive,
  selectItemInView,
} from "../utils/libraryViews";

const labels = {
  show: "parent-menu-show",
  assign: "parent-menu-assign",
  change: "parent-menu-change",
  unlink: "parent-menu-unlink",
} as const;
type Command = keyof typeof labels;
type TypeLabel = (type: string) => string;
const dispose: Array<() => void> = [];
let generation = 0;

function contribution(items: Zotero.Item[]): Zotero.Item | null {
  if (items?.length !== 1) return null;
  const item = items[0];
  if (!item?.id || item.deleted || !isLinkableChild(item)) return null;
  return item;
}

function visible(command: Command, item: Zotero.Item | null) {
  if (!item) return false;
  const library = Zotero.Libraries.get(item.libraryID);
  if (!library) return false;
  if (command === "show") return !!getLinkedParent(item);
  if (!library.editable) return false;
  return command === "assign" ? !hasParentLine(item) : hasParentLine(item);
}

// As in Zotero's relatedBox.js. The dialog itself handles cancellation on unload.
async function choose(
  win: any,
  child: Zotero.Item,
): Promise<Zotero.Item | null> {
  const io = {
    dataIn: null,
    dataOut: null as number[] | null,
    deferred: (Zotero.Promise as any).defer(),
    itemTreeID: addon.data.config.addonRef + "-choose-main-work",
    filterLibraryIDs: [child.libraryID],
    singleSelection: true,
    multiSelect: false,
    onlyRegularItems: true,
  };
  win.openDialog(
    "chrome://zotero/content/selectItemsDialog.xhtml",
    "",
    "chrome,dialog=no,centerscreen,resizable=yes",
    io,
  );
  await io.deferred.promise;
  if (io.dataOut?.length !== 1) return null;
  const items = await Zotero.Items.getAsync(io.dataOut);
  return items[0] ?? null;
}

function explain(
  win: any,
  reason: ParentLinkFailure,
  child: Zotero.Item,
  typeLabel: TypeLabel,
) {
  const keys = {
    notChild: "parent-unavailable",
    noParent: "parent-not-found",
    wrongLibrary: "parent-wrong-library",
    wrongType: "parent-wrong-type",
    parentTrashed: "parent-trash",
    sameItem: "parent-same",
    notEditable: "parent-readonly",
    saveFailed: "parent-save-failed",
  } as const;
  const type = getRelationRuleForChildItem(child)?.parentTypeName;
  Services.prompt.alert(
    win,
    "MyZot",
    getString(keys[reason], { args: { type: typeLabel(type || "") } }),
  );
}

function confirmChange(
  win: any,
  child: Zotero.Item,
  command: Exclude<Command, "show">,
  next: Zotero.Item | null,
) {
  const prompt = Services.prompt as any;
  const flags =
    prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING +
    prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_IS_STRING +
    prompt.BUTTON_POS_1_DEFAULT;
  const assign = command === "assign";
  const question = assign ? "parent-assign-question" : "parent-change-question";
  const accept = assign ? "parent-assign-ok" : "parent-change-ok";
  let message = next
    ? getString(question, {
        args: {
          title: next.getField("title") || getString("reconcile-item-untitled"),
        },
      })
    : getString("parent-unlink-question");
  if (!assign && countParentLines(child) > 1) {
    message += "\n\n" + getString("parent-multiple-warning");
  }
  return (
    prompt.confirmEx(
      win,
      "MyZot",
      message,
      flags,
      getString(next ? accept : "parent-unlink-ok"),
      getString("reconcile-undo-confirm-cancel"),
      "",
      null,
      { value: false },
    ) === 0
  );
}

async function run(command: Command, typeLabel: TypeLabel, context?: any) {
  // Zotero 11: several windows and library tabs. The menu element names its
  // window (ownerGlobal is undefined there, documentGlobal replaces it) and
  // the context names its tab; both stay fixed for the whole async command.
  const win: any =
    getElementWindow(context?.menuElem) ?? Zotero.getMainWindow();
  const view = getContextLibraryView(win, context);
  if (!view) return;
  const selected = () =>
    isViewLive(view) ? contribution(getViewSelectedItems(view)) : null;
  const child = selected();
  if (
    !child ||
    (context && context.items?.[0]?.id !== child.id) ||
    !visible(command, child)
  )
    return;
  const version = generation;
  const extra = child.getField("extra");
  const modified = child.dateModified;
  // The picker is non-modal. Don't apply its result to a changed selection or profile.
  const current = () => {
    if (version !== generation || win.closed) return false;
    if (
      selected() !== child ||
      child.getField("extra") !== extra ||
      child.dateModified !== modified
    ) {
      Services.prompt.alert(
        win,
        "MyZot",
        getString("parent-selection-changed"),
      );
      return false;
    }
    const library = Zotero.Libraries.get(child.libraryID);
    if (!library || !library.editable) {
      explain(win, "notEditable", child, typeLabel);
      return false;
    }
    return true;
  };
  try {
    const parent = getLinkedParent(child);
    if (command === "show") {
      if (parent) await selectItemInView(win, view, parent.id);
      return;
    }
    if (command === "unlink") {
      if (!confirmChange(win, child, command, null) || !current()) return;
      const result = await unlinkChildFromParent(child);
      if (!result.ok) explain(win, result.reason, child, typeLabel);
      return;
    }
    const next = await choose(win, child);
    if (!next || !current() || next.id === parent?.id) return;
    const check = checkParentCandidate(child, next);
    if (!check.ok) return explain(win, check.reason, child, typeLabel);
    if (!confirmChange(win, child, command, next) || !current()) return;
    const result = await linkChildToParent(child, next);
    if (!result.ok) explain(win, result.reason, child, typeLabel);
  } catch (error) {
    Zotero.logError(error as Error);
    if (version === generation && !win.closed)
      Services.prompt.alert(win, "MyZot", getString("parent-command-failed"));
  }
}

export function registerParentLinkMenu(typeLabel: TypeLabel) {
  unregisterParentLinkMenu();
  const base = addon.data.config.addonRef + "-main-work";
  const manager = (Zotero as any).MenuManager;
  const commands = Object.keys(labels) as Command[];
  try {
    if (manager?.registerMenu) {
      const id = manager.registerMenu({
        menuID: base,
        pluginID: addon.data.config.addonID,
        target: "main/library/item",
        menus: commands.map((command) => ({
          menuType: "menuitem",
          onShowing: (_ev: Event, context: any) => {
            context.menuElem.setAttribute("label", getString(labels[command]));
            context.setVisible(visible(command, contribution(context.items)));
          },
          onCommand: (_ev: Event, context: any) =>
            run(command, typeLabel, context).catch((e) => Zotero.logError(e)),
        })),
      });
      if (typeof id !== "string")
        throw new Error("Main work menu registration failed");
      dispose.push(() => manager.unregisterMenu(id));
      return;
    }
    for (const command of commands) {
      const id = base + "-" + command;
      const menu = (ztoolkit as any).Menu;
      menu.register("item", {
        tag: "menuitem",
        id,
        label: getString(labels[command]),
        isHidden: () =>
          !visible(
            command,
            contribution(
              (ztoolkit.getGlobal("ZoteroPane") as any).getSelectedItems(),
            ),
          ),
        commandListener: () =>
          run(command, typeLabel).catch((e) => Zotero.logError(e)),
      });
      dispose.push(() => menu.unregister(id));
    }
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

export function unregisterParentLinkMenu() {
  generation++;
  for (const remove of dispose.splice(0)) {
    try {
      remove();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}
