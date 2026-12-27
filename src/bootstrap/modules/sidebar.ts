import { config } from '../../../package.json';
import { G } from './global';

const dashboards = new Map<number, Set<HTMLIFrameElement>>();
const dashboardItemIDs = new WeakMap<HTMLIFrameElement, number>();
const dashboardObservers = new WeakMap<HTMLIFrameElement, ResizeObserver>();
const summaryPreviousPanels = new WeakMap<XULDeckElement, XULElement>();

export function updateDashboard(id?: number) {
    if (!id || !addon.getPref('enableRealTimeDashboard')) return;
    for (const iframe of dashboards.get(id) ?? []) iframe.contentWindow?.postMessage({ id }, '*');
}

function getDashboardIframe(body: HTMLDivElement) {
    return body.getElementsByTagName('iframe')[0] as HTMLIFrameElement | undefined;
}

function getItemID(item?: Zotero.Item) {
    return item?.id;
}

function injectAddon(iframe: HTMLIFrameElement) {
    const win = iframe.contentWindow as any;
    if (!win) return;
    win.addon = addon;
    if (win.wrappedJSObject) win.wrappedJSObject.addon = addon;
}

function registerDashboard(iframe: HTMLIFrameElement, itemID: number) {
    const previousItemID = dashboardItemIDs.get(iframe);
    if (previousItemID == itemID) return;
    if (previousItemID) {
        const previousDashboards = dashboards.get(previousItemID);
        previousDashboards?.delete(iframe);
        if (!previousDashboards?.size) dashboards.delete(previousItemID);
    }
    const itemDashboards = dashboards.get(itemID) ?? new Set<HTMLIFrameElement>();
    itemDashboards.add(iframe);
    dashboards.set(itemID, itemDashboards);
    dashboardItemIDs.set(iframe, itemID);
}

function unregisterDashboard(iframe?: HTMLIFrameElement, destroy = false) {
    if (!iframe) return;
    const itemID = dashboardItemIDs.get(iframe);
    if (itemID) {
        const itemDashboards = dashboards.get(itemID);
        itemDashboards?.delete(iframe);
        if (!itemDashboards?.size) dashboards.delete(itemID);
        dashboardItemIDs.delete(iframe);
    }
    if (destroy) {
        dashboardObservers.get(iframe)?.disconnect();
        dashboardObservers.delete(iframe);
    }
}

function getSummaryFrame(content: XULDeckElement) {
    return Array.from(content.children).find(child => child.classList.contains('chartero-summary-iframe')) as
        | HTMLIFrameElement
        | undefined;
}

/**
 * 初始化侧边栏TabPanel
 */
export function registerPanels() {
    function post(body: HTMLDivElement, message: object | string) {
        const iframe = getDashboardIframe(body);
        if (!iframe?.contentWindow) {
            addon.log(new Error('Dashboard iframe not found'));
            return;
        }
        if (iframe.contentDocument?.readyState === 'complete') iframe.contentWindow.postMessage(message, '*');
        else
            iframe.addEventListener('load', () => iframe.contentWindow?.postMessage(message, '*'), {
                capture: true,
                once: true,
            });
        addon.log(message, iframe.contentDocument?.readyState);
    }
    const tabs = ['overview', 'group' /*'relation',*/];

    Zotero.ItemPaneManager.registerSection({
        paneID: 'chartero-dashboard',
        pluginID: config.addonID,
        header: {
            l10nID: 'chartero-dashboardSection',
            icon: `resource://${config.addonName}/icons/sidebar.svg`,
        },
        sidenav: {
            l10nID: 'chartero-dashboardSection',
            icon: `resource://${config.addonName}/icons/sidebar.svg`,
        },
        sectionButtons: tabs.map(tab => ({
            type: tab,
            l10nID: `chartero-dashboard-${tab}`,
            icon: `resource://${config.addonName}/icons/${tab == 'overview' ? 'information.png' : `${tab}.svg`}`,
            onClick(args) {
                post(args.body, { tab });
                args.setSectionButtonStatus(tab, { disabled: true });
                args.setSectionButtonStatus(args.body.dataset.tab!, { disabled: false });
                args.body.dataset.tab = tab;
            },
        })),
        onInit: args => {
            const iframe = addon.ui.appendElement(
                    {
                        tag: 'iframe',
                        namespace: 'xul',
                        attributes: { src: 'chrome://chartero/content/dashboard/index.html' },
                        styles: { height: '100%', width: '100%' },
                        enableElementRecord: false,
                    },
                    args.body,
                ) as HTMLIFrameElement,
                ResizeObserver = G('ResizeObserver'), // 切换页面时自动调整高度
                observer = new ResizeObserver(
                    ([entry]) => entry && (args.body.style.height = `${entry.contentRect.height}px`),
                );
            dashboardObservers.set(iframe, observer);
            injectAddon(iframe);
            const itemID = getItemID(args.item);
            if (itemID) registerDashboard(iframe, itemID);
            iframe.addEventListener(
                'load',
                () => {
                    injectAddon(iframe);
                    const root = iframe.contentDocument?.documentElement;
                    if (root) observer.observe(root);
                },
                { capture: true, once: true },
            );

            // 默认第一页
            args.setSectionButtonStatus('overview', { disabled: true });
            args.body.dataset.tab = 'overview';
            if (itemID) post(args.body, { id: itemID });
        },
        onDestroy: args => unregisterDashboard(getDashboardIframe(args.body), true),
        onRender: () => {},
        onItemChange: args => {
            const iframe = getDashboardIframe(args.body);
            const itemID = getItemID(args.item);
            if (!itemID) {
                unregisterDashboard(iframe);
                return;
            }
            if (iframe) registerDashboard(iframe, itemID);
            const hidden = args.item?.libraryID == Zotero.Libraries.userLibraryID;
            args.setSectionButtonStatus('group', { hidden });
            if (hidden && args.body.dataset.tab == 'group') {
                args.setSectionButtonStatus('overview', { disabled: true });
                args.setSectionButtonStatus('group', { disabled: false });
                args.body.dataset.tab = 'overview';
                post(args.body, { tab: 'overview' });
            }
            post(args.body, { id: itemID });
        },
    });
}

export function renderSummaryPanel(
    ids: number[],
    win: _ZoteroTypes.MainWindow = Zotero.getMainWindow(),
    libraryView?: { getElement?(id: string): Element | null },
) {
    const content = (libraryView?.getElement?.('zotero-item-pane-content') ??
        win.document.getElementById('zotero-item-pane-content')) as unknown as XULDeckElement | null;
    if (!content) return;
    if (!ids.length || ids.length > addon.getPref('maxSummaryItems')) {
        const summary = getSummaryFrame(content);
        if (summary && content.selectedPanel == (summary as unknown as XULElement)) {
            const previousPanel = summaryPreviousPanels.get(content);
            if (previousPanel?.isConnected) content.selectedPanel = previousPanel;
            else content.selectedIndex = 0;
        }
        summary?.remove();
        summaryPreviousPanels.delete(content);
        return;
    }
    const summary: any =
        getSummaryFrame(content) ??
        addon.ui.createElement(win.document, 'iframe', {
            namespace: 'xul',
            classList: ['chartero-summary-iframe'],
            attributes: {
                src: 'chrome://chartero/content/summary/index.html',
            },
            styles: { height: '100%', width: '100%' },
        });

    if (summary.parentElement != content) {
        if (content.selectedPanel) summaryPreviousPanels.set(content, content.selectedPanel);
        content.appendChild(summary);
        summary.contentWindow.wrappedJSObject.addon = addon;
        summary.contentWindow.addEventListener('load', () => summary.contentWindow.postMessage(ids));
    } else summary.contentWindow.postMessage(ids);
    content.selectedPanel = summary;
}
