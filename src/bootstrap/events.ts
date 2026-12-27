import { wait } from 'zotero-plugin-toolkit';
import { config } from '../../package.json';
import addItemColumns from './modules/columns';
import { addDebugMenu } from './modules/debug';
import {
    hideDeleteMenuForHistory,
    initReaderAlert,
    patchedZoteroSearch,
    protectData,
} from './modules/history/misc';
import addImagesPanelForReader from './modules/images/images';
import { mountMinimap, updateMinimap } from './modules/minimap/minimap';
import initPrefsPane from './modules/prefs';
import { registerPanels, renderSummaryPanel, updateDashboard } from './modules/sidebar';
import { DebuggerBackend, ICON_URL } from './modules/utils';

interface ItemsViewLike {
    onSelect: {
        addListener(listener: () => void): void;
        removeListener(listener: () => void): void;
    };
    getSelectedItems?(asIDs: true): number[];
    getSortedItems?(asIDs: true): number[];
    viewMode?: string;
}

interface LibraryViewLike {
    itemsView?: ItemsViewLike;
    getElement?(id: string): Element | null;
}

const libraryViewListeners = new Map<object, { itemsView: ItemsViewLike; listener: () => void }>(),
    renderSummaryPanelDebounced = Zotero.Utilities.debounce(
        (ids: number[], win?: _ZoteroTypes.MainWindow, libraryView?: LibraryViewLike) =>
            renderSummaryPanel(ids, win, libraryView),
        333,
    );

export function onAddonLoad() {
    addon.log('Initializing Chartero addon...');

    // 注册设置面板
    Zotero.PreferencePanes.register({
        pluginID: config.addonID,
        src: rootURI + 'content/preferences.xhtml',
        scripts: [rootURI + 'content/preferences.js'],
        stylesheets: [rootURI + 'content/preferences.css'],
        image: rootURI + 'content/icons/icon32.png',
        helpURL: addon.locale.helpURL,
        label: config.addonName,
    });

    addon.notifierID = Zotero.Notifier.registerObserver({ notify: onNotify }, ['tab', 'setting', 'item']);

    addon.addPrefsObserver(() => {
        if (addon.getPref('scanPeriod') < 1) addon.setPref('scanPeriod', 1);
        addon.history.unregister();
        addon.history.register(addon.getPref('scanPeriod'));
    }, 'scanPeriod');
    const notifyExcludedTagRulesChanged = () => {
        for (const win of Zotero.getMainWindows())
            (
                win.document.querySelectorAll(
                    'iframe.chartero-summary-iframe',
                ) as NodeListOf<HTMLIFrameElement>
            ).forEach((frame: HTMLIFrameElement) => frame.contentWindow?.postMessage('updateExcludedTags'));
        addon.log('Updating excluded tag rules');
    };
    addon.addPrefsObserver(notifyExcludedTagRulesChanged, 'excludedTags');
    addon.addPrefsObserver(notifyExcludedTagRulesChanged, 'excludedTagPatterns');

    addon.history.register(addon.getPref('scanPeriod'));
    addon.patchSearch.setData({
        target: Zotero.Search.prototype,
        funcSign: 'search',
        enabled: true,
        patcher: patchedZoteroSearch,
    });

    registerPanels();

    Zotero.Reader.registerEventListener('renderToolbar', e => onOpenReader(e.reader), config.addonID);
    const existingReaders = (
        Zotero.Reader as typeof Zotero.Reader & {
            _readers?: _ZoteroTypes.ReaderInstance[];
        }
    )._readers;
    existingReaders?.forEach(reader => void onOpenReader(reader));

    addItemColumns();
    addon.log('Chartero initialized successfully!');
    if (__dev__)
        // 路径以/test开头可绕过Zotero安全限制
        Zotero.Server.Endpoints['/test/chartero'] = DebuggerBackend;
}

export function onMainWindowLoad(win: _ZoteroTypes.MainWindow) {
    addon.registerListener(
        win.document.getElementById('zotero-itemmenu')!,
        'popupshowing',
        hideDeleteMenuForHistory,
    );

    (win as any).MozXULElement.insertFTLIfNeeded('chartero-prefs.ftl');

    registerOverviewMenu(win);
    if (__dev__) addDebugMenu();

    const pane = win.ZoteroPane_Local as typeof win.ZoteroPane_Local & {
        libraryViews?: LibraryViewLike[];
    };
    if (pane.libraryViews) {
        pane.libraryViews.forEach(libraryView => onLibraryViewLoad(win, libraryView));
        return;
    }

    // Zotero 9/10 compatibility path. Zotero 11 uses onLibraryViewLoad.
    const itemsTree = win.document.getElementById('zotero-items-tree'),
        observer: MutationObserver = new (win as any).MutationObserver(() => {
            if (pane.itemsView) {
                observer.disconnect();
                onLibraryViewLoad(win, { itemsView: pane.itemsView as unknown as ItemsViewLike });
            }
        });
    if (pane.itemsView) onLibraryViewLoad(win, { itemsView: pane.itemsView as unknown as ItemsViewLike });
    else if (itemsTree) observer.observe(itemsTree, { childList: true });
}

let overviewMenuRegistered = false;

function registerOverviewMenu(win: _ZoteroTypes.MainWindow) {
    const menuManager = (Zotero as any).MenuManager;
    if (!overviewMenuRegistered && typeof menuManager?.registerMenu == 'function') {
        try {
            menuManager.registerMenu({
                menuID: 'chartero-library-overview',
                pluginID: config.addonID,
                target: 'main/menubar/tools',
                menus: [
                    {
                        menuType: 'menuitem',
                        l10nID: 'chartero-overviewMenu',
                        icon: ICON_URL,
                        onCommand: (_event: Event, context: any) => {
                            const commandWindow = context?.menuElem?.ownerDocument?.defaultView;
                            openOverview(commandWindow ?? Zotero.getMainWindow());
                        },
                    },
                ],
            });
            overviewMenuRegistered = true;
            return;
        } catch (error) {
            addon.log('Unable to register Library Overview with Zotero.MenuManager', error);
        }
    }
    if (overviewMenuRegistered) return;

    const doc = win.document,
        menuID = 'chartero-menu-library-overview';
    if (doc.getElementById(menuID)) return;

    // Zotero 11 no longer exposes the old View menu in all layouts. Prefer Tools,
    // while retaining the View popup as a compatibility fallback for older versions.
    const popup = doc.querySelector(
        '#menu_ToolsPopup, #menu_toolsPopup, #menu_viewPopup',
    ) as XUL.MenuPopup | null;
    if (!popup) {
        addon.log('Unable to register Library Overview: no supported main-menu popup was found');
        return;
    }

    const result = addon.menu.register(popup, {
        tag: 'menuitem',
        id: menuID,
        label: addon.locale.overview,
        commandListener: () => openOverview(win),
        icon: ICON_URL,
    });
    if (result === false) addon.log('Unable to register Library Overview menu item');
}

export function onLibraryViewLoad(win: _ZoteroTypes.MainWindow, view: object) {
    if (libraryViewListeners.has(view)) return;
    const libraryView = view as LibraryViewLike,
        itemsView = libraryView.itemsView;
    if (!itemsView) return;
    const listener = () => void onItemSelect(win, libraryView);
    itemsView.onSelect.addListener(listener);
    libraryViewListeners.set(view, { itemsView, listener });
}

export function onLibraryViewUnload(view: object) {
    const registered = libraryViewListeners.get(view);
    if (!registered) return;
    registered.itemsView.onSelect.removeListener(registered.listener);
    libraryViewListeners.delete(view);
}

export function unregisterLibraryViewListeners() {
    for (const [view] of libraryViewListeners) onLibraryViewUnload(view);
}

export function openReport() {
    Zotero.openInViewer(`chrome://${config.addonName}/content/report/index.html`, {
        onLoad(doc) {
            (doc.defaultView as any).wrappedJSObject.addon = addon;
            doc.defaultView?.postMessage('ready', '*');
        },
    });
}

export function openOverview(win: _ZoteroTypes.MainWindow = Zotero.getMainWindow()) {
    const Zotero_Tabs = win.Zotero_Tabs;
    if (addon.overviewTabID) {
        Zotero_Tabs.select(addon.overviewTabID);
        return;
    }

    const { id, container } = Zotero_Tabs.add({
        type: 'library',
        title: addon.locale.overview,
        data: {},
        select: true,
        onClose: () => (addon.overviewTabID = undefined),
    });
    addon.overviewTabID = id;

    const overview = addon.ui.appendElement(
        {
            tag: 'iframe',
            namespace: 'xul',
            attributes: {
                flex: 1,
                src: `chrome://${config.addonName}/content/overview/index.html`,
            },
            styles: {
                height: '100%',
                width: '100%',
            },
        },
        container,
    ) as HTMLIFrameElement;
    const injectAddon = () => {
        const win = overview.contentWindow as any;
        if (!win) return;
        (win as any).addon = addon;
        (win as any).wrappedJSObject && ((win as any).wrappedJSObject.addon = addon);
    };
    injectAddon();
    addon.registerListener(overview, 'load', injectAddon, { once: true });
}

export function onHistoryRecord(reader: _ZoteroTypes.ReaderInstance) {
    updateDashboard(reader.itemID);
    try {
        updateMinimap(reader);
    } catch (error) {
        addon.log('Unable to update reader minimap', error);
    }
}

export async function onItemSelect(
    win: _ZoteroTypes.MainWindow = Zotero.getMainWindow(),
    libraryView?: LibraryViewLike,
) {
    const tabs = win.Zotero_Tabs as typeof win.Zotero_Tabs & { selectedIsLibrary?: boolean };
    if (!(tabs.selectedIsLibrary ?? tabs.selectedType == 'library')) return;

    const pane = win.ZoteroPane_Local,
        itemsView = libraryView?.itemsView ?? (pane.itemsView as unknown as ItemsViewLike | null),
        items = itemsView?.getSelectedItems?.(true) ?? pane.getSelectedItems(true),
        context = [win, libraryView] as const;
    if (!items.length) {
        const unsupportedViews = new Set(['trash', 'duplicates', 'publications', 'feed']);
        renderSummaryPanelDebounced(
            itemsView?.viewMode && unsupportedViews.has(itemsView.viewMode)
                ? []
                : (itemsView?.getSortedItems?.(true) ?? pane.getSortedItems(true)),
            ...context,
        );
    } else if (items.length == 1) renderSummaryPanelDebounced([], ...context);
    else renderSummaryPanelDebounced(items, ...context);
}

export async function onNotify(
    event: _ZoteroTypes.Notifier.Event,
    type: _ZoteroTypes.Notifier.Type,
    ids: string[] | number[],
    extraData: _ZoteroTypes.anyObj,
) {
    // addon.log('onNotify: ', event, type, ids, extraData);
    if (event == 'redraw' && type == 'setting' && ids[0] == config.addonName)
        initPrefsPane(extraData as Window);

    if (type == 'item') protectData(event, ids);
}

export async function onOpenReader(reader: _ZoteroTypes.ReaderInstance) {
    await wait.waitForReader(reader);
    try {
        if (addon.getPref('enableAllImages')) await addImagesPanelForReader(reader);
    } catch (error) {
        addon.log('Image panel is unavailable for this Zotero reader', error);
    }
    try {
        if (addon.getPref('enableMinimap')) mountMinimap(reader);
    } catch (error) {
        addon.log('Minimap is unavailable for this Zotero reader', error);
    }
    if (addon.getPref('enableReaderAlert')) {
        const doc = reader._iframe?.contentDocument ?? reader._iframeWindow?.document;
        if (doc) initReaderAlert(doc);
    }
}
