import { expect, test, type Page } from "@playwright/test";

async function waitForCanvasReady(page: Page) {
  await page.waitForFunction(() => {
    const api = (window as unknown as {
      __UNFURL_TEST_API__?: {
        getSnapshot: () => { loaded: boolean; visibleNodeIds: string[] };
      };
    }).__UNFURL_TEST_API__;
    return Boolean(api && api.getSnapshot().loaded && api.getSnapshot().visibleNodeIds.length > 0);
  });
  await page.evaluate(async () => {
    await (window as unknown as {
      __UNFURL_TEST_API__: { waitForIdle: () => Promise<void> };
    }).__UNFURL_TEST_API__.waitForIdle();
  });
  // Allow spring physics to settle cleanly
  await page.waitForTimeout(380);
}

test.describe("Unfurl In-Place Expanding Canvas", () => {
  test("renders collapsed landscape, unfurls in-place on double-click, unfurls bundled edge endpoints, and reveals hidden L4 DB via Cmd+K with URL restore", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    // 1. Initial load of ecommerce-platform
    await page.goto("/");
    await waitForCanvasReady(page);

    const canvas = page.getByTestId("unfurl-canvas");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();

    const snap0 = await page.evaluate(() =>
      (window as unknown as { __UNFURL_TEST_API__: { getSnapshot: () => {
        visibleNodeIds: string[];
        visibleNodeModes: Record<string, string>;
        visibleEdgeIds: string[];
      } } }).__UNFURL_TEST_API__.getSnapshot(),
    );

    expect(snap0.visibleNodeIds).toContain("mall");
    expect(snap0.visibleNodeIds).toContain("payment");
    expect(snap0.visibleNodeIds).toContain("customer");
    expect(snap0.visibleNodeModes["mall"]).toBe("collapsed");
    expect(snap0.visibleEdgeIds).toContain("edge:mall->payment");

    // 2. Double-click 'mall' card on the canvas to unfurl in place
    const mallBefore = await page.evaluate(() =>
      (window as unknown as {
        __UNFURL_TEST_API__: {
          getNodeScreenRect: (id: string) => { x: number; y: number; width: number; height: number } | null;
        };
      }).__UNFURL_TEST_API__.getNodeScreenRect("mall"),
    );
    expect(mallBefore).not.toBeNull();

    await page.mouse.dblclick(
      box!.x + mallBefore!.x + mallBefore!.width / 2,
      box!.y + mallBefore!.y + mallBefore!.height / 2,
    );
    await waitForCanvasReady(page);

    const snap1 = await page.evaluate(() => {
      const api = (window as unknown as {
        __UNFURL_TEST_API__: {
          getSnapshot: () => {
            expandedIds: string[];
            visibleNodeIds: string[];
            visibleNodeModes: Record<string, string>;
            visibleEdgeIds: string[];
          };
          getNodeWorldRect: (id: string) => { x: number; y: number; width: number; height: number } | null;
        };
      }).__UNFURL_TEST_API__;
      return {
        ...api.getSnapshot(),
        mallRect: api.getNodeWorldRect("mall"),
        ordersRect: api.getNodeWorldRect("mall.orders"),
      };
    });

    expect(snap1.expandedIds).toContain("mall");
    expect(snap1.visibleNodeModes["mall"]).toBe("container");
    expect(snap1.visibleNodeIds).toContain("mall.edge");
    expect(snap1.visibleNodeIds).toContain("mall.orders");
    expect(snap1.visibleNodeIds).toContain("mall.inventory");
    expect(snap1.ordersRect!.x).toBeGreaterThanOrEqual(snap1.mallRect!.x);
    expect(snap1.ordersRect!.y).toBeGreaterThanOrEqual(snap1.mallRect!.y);

    // 3. Fit expanded scene into viewport, then click bundled cross-system edge 'edge:mall.orders->payment'
    await page.getByRole("button", { name: "Fit" }).click();
    await page.waitForTimeout(450);

    const edgeMid = await page.evaluate(() =>
      (window as unknown as {
        __UNFURL_TEST_API__: {
          getEdgeScreenMidpoint: (id: string) => { x: number; y: number } | null;
        };
      }).__UNFURL_TEST_API__.getEdgeScreenMidpoint("edge:mall.orders->payment"),
    );
    expect(edgeMid).not.toBeNull();

    await page.mouse.click(box!.x + edgeMid!.x, box!.y + edgeMid!.y);
    const popover = page.getByTestId("edge-unfurl-popover");
    await expect(popover).toBeVisible();

    await page.getByTestId("unfurl-all-endpoints-btn").click();
    await waitForCanvasReady(page);

    const snap2 = await page.evaluate(() =>
      (window as unknown as {
        __UNFURL_TEST_API__: {
          getSnapshot: () => {
            expandedIds: string[];
            visibleNodeIds: string[];
            visibleEdgeIds: string[];
          };
        };
      }).__UNFURL_TEST_API__.getSnapshot(),
    );
    expect(snap2.expandedIds).toContain("mall.orders");
    expect(snap2.expandedIds).toContain("payment");
    expect(snap2.visibleNodeIds).toContain("mall.orders.saga");
    expect(snap2.visibleNodeIds).toContain("payment.checkout_api");
    expect(snap2.visibleEdgeIds).toContain("edge:mall.orders.saga->payment.checkout_api");

    // 4. Cmd+K deep search for 'stock_db' (still folded inside mall.inventory) -> auto-unfurl + URL hash persistence
    await page.keyboard.press("Control+k");
    const cmdKModal = page.getByTestId("cmd-k-modal");
    await expect(cmdKModal).toBeVisible();

    const input = page.getByTestId("cmd-k-input");
    await input.fill("stock_db");
    await page.keyboard.press("Enter");
    await waitForCanvasReady(page);

    const snap3 = await page.evaluate(() =>
      (window as unknown as {
        __UNFURL_TEST_API__: {
          getSnapshot: () => {
            expandedIds: string[];
            visibleNodeIds: string[];
            selectedNodeId: string | null;
          };
        };
      }).__UNFURL_TEST_API__.getSnapshot(),
    );
    expect(snap3.expandedIds).toContain("mall.inventory");
    expect(snap3.visibleNodeIds).toContain("mall.inventory.stock_db");
    expect(snap3.selectedNodeId).toBe("mall.inventory.stock_db");

    const hashAfterSearch = await page.evaluate(() => window.location.hash);
    expect(hashAfterSearch).toContain("exp=");
    expect(hashAfterSearch).toContain("mall.inventory");

    // Reload page and confirm exact expandedIds restored from URL hash
    await page.reload();
    await waitForCanvasReady(page);

    const snapReloaded = await page.evaluate(() =>
      (window as unknown as {
        __UNFURL_TEST_API__: {
          getSnapshot: () => { expandedIds: string[]; visibleNodeIds: string[] };
        };
      }).__UNFURL_TEST_API__.getSnapshot(),
    );
    expect(snapReloaded.expandedIds).toEqual(snap3.expandedIds);
    expect(snapReloaded.visibleNodeIds).toContain("mall.inventory.stock_db");

    expect(errors).toEqual([]);
  });

  test("supports 100% mouse-free pure keyboard workflow (spatial nav, pan/zoom, unfurl, edge-unfurl, views & shortcut sheet)", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    await page.goto("/");
    await waitForCanvasReady(page);

    const getState = () =>
      page.evaluate(() => {
        const api = (window as unknown as {
          __UNFURL_TEST_API__: {
            getSnapshot: () => {
              loaded: boolean;
              expandedIds: string[];
              visibleNodeIds: string[];
              visibleNodeModes: Record<string, string>;
              visibleEdgeIds: string[];
              selectedNodeId: string | null;
              selectedEdgeId: string | null;
              spotlightId: string | null;
              rootScope: string | null;
              inspectorVisible: boolean;
              minimapVisible: boolean;
            };
            getCamera: () => { panX: number; panY: number; zoom: number } | null;
            getMinimapRect: () => { x: number; y: number; width: number; height: number } | null;
            getNodeWorldRect: (
              id: string,
            ) => { x: number; y: number; width: number; height: number } | null;
          };
        }).__UNFURL_TEST_API__;
        const snap = api.getSnapshot();
        return {
          ...snap,
          camera: api.getCamera(),
          minimapRect: api.getMinimapRect(),
          selectedRect: snap.selectedNodeId
            ? api.getNodeWorldRect(snap.selectedNodeId)
            : null,
        };
      });

    // 1. Sequential Tab focus & "/" search jump to 'mall'
    await page.keyboard.press("Tab");
    const afterTab1 = await getState();
    expect(afterTab1.selectedNodeId).not.toBeNull();

    await page.keyboard.press("Tab");
    const afterTab2 = await getState();
    expect(afterTab2.selectedNodeId).not.toBe(afterTab1.selectedNodeId);

    await page.keyboard.press("/");
    await expect(page.getByTestId("cmd-k-modal")).toBeVisible();
    await page.getByTestId("cmd-k-input").fill("mall");
    await page.keyboard.press("Enter");
    await waitForCanvasReady(page);

    const onMall = await getState();
    expect(onMall.selectedNodeId).toBe("mall");
    expect(onMall.visibleNodeModes["mall"]).toBe("collapsed");

    // 2. 2D spatial navigation (L right, H left)
    await page.keyboard.press("l");
    const afterRight = await getState();
    expect(afterRight.selectedNodeId).not.toBe("mall");
    expect(afterRight.selectedRect!.x).toBeGreaterThan(onMall.selectedRect!.x);

    await page.keyboard.press("h");
    const afterLeft = await getState();
    expect(afterLeft.selectedRect!.x).toBeLessThan(afterRight.selectedRect!.x);

    // Ensure 'mall' is selected via "/" (still zero mouse)
    if (afterLeft.selectedNodeId !== "mall") {
      await page.keyboard.press("/");
      await page.getByTestId("cmd-k-input").fill("mall");
      await page.keyboard.press("Enter");
      await waitForCanvasReady(page);
    }

    // 3. Unfurl 'mall' via Enter (selection stays pinned on 'mall'), step into child with ], climb back with [, collapse with C, re-open with O
    await page.keyboard.press("Enter");
    await waitForCanvasReady(page);

    const unfurledMall = await getState();
    expect(unfurledMall.expandedIds).toContain("mall");
    expect(unfurledMall.visibleNodeModes["mall"]).toBe("container");
    expect(unfurledMall.selectedNodeId).toBe("mall");

    await page.keyboard.press("]");
    const insideChild = await getState();
    expect(insideChild.selectedNodeId?.startsWith("mall.")).toBe(true);

    await page.keyboard.press("[");
    const climbedBack = await getState();
    expect(climbedBack.selectedNodeId).toBe("mall");

    await page.keyboard.press("c");
    await waitForCanvasReady(page);
    const collapsedMall = await getState();
    expect(collapsedMall.expandedIds).not.toContain("mall");
    expect(collapsedMall.visibleNodeModes["mall"]).toBe("collapsed");

    await page.keyboard.press("o");
    await waitForCanvasReady(page);
    const reopenedMall = await getState();
    expect(reopenedMall.expandedIds).toContain("mall");

    // 4. Zero-mouse Edge-Unfurl: jump to 'mall.orders', cycle incident edges with E, press Enter to unfurl endpoints
    await page.keyboard.press("/");
    await page.getByTestId("cmd-k-input").fill("mall.orders");
    await page.keyboard.press("Enter");
    await waitForCanvasReady(page);

    let edgeState = await getState();
    expect(edgeState.selectedNodeId).toBe("mall.orders");
    const maxEdgeCycles = Math.max(6, edgeState.visibleEdgeIds.length + 2);
    for (let i = 0; i < maxEdgeCycles; i++) {
      await page.keyboard.press("e");
      edgeState = await getState();
      if (edgeState.selectedEdgeId === "edge:mall.orders->payment") {
        break;
      }
    }
    expect(edgeState.selectedEdgeId).toBe("edge:mall.orders->payment");
    await expect(page.getByTestId("edge-unfurl-popover")).toBeVisible();

    await page.keyboard.press("Enter");
    await waitForCanvasReady(page);

    const afterEdgeUnfurl = await getState();
    expect(afterEdgeUnfurl.expandedIds).toContain("mall.orders");
    expect(afterEdgeUnfurl.expandedIds).toContain("payment");
    expect(afterEdgeUnfurl.visibleEdgeIds).toContain(
      "edge:mall.orders.saga->payment.checkout_api",
    );

    // 5. Keyboard 120fps camera pan (ArrowRight & Shift+H), zoom (=, 0), and Fit (F)
    const cam0 = (await getState()).camera!;
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(80);
    const cam1 = (await getState()).camera!;
    expect(cam1.panX).toBeLessThan(cam0.panX);

    await page.keyboard.press("Shift+H");
    await page.waitForTimeout(80);
    const cam2 = (await getState()).camera!;
    expect(cam2.panX).toBeGreaterThan(cam1.panX);

    await page.keyboard.press("=");
    await page.waitForTimeout(320);
    const camZoomIn = (await getState()).camera!;
    expect(camZoomIn.zoom).toBeGreaterThan(cam2.zoom);

    await page.keyboard.press("0");
    await page.waitForTimeout(360);
    const camReset = (await getState()).camera!;
    expect(Math.abs(camReset.zoom - 1)).toBeLessThan(0.06);

    await page.keyboard.press("f");
    await page.waitForTimeout(320);

    // 6. Keyboard Views menu (V + ArrowDown + Esc), Shortcut sheet (? + Esc), Inspector toggle (I), Collapse All (Shift+C)
    await page.keyboard.press("v");
    const viewsMenu = page.getByTestId("views-menu");
    await expect(viewsMenu).toBeVisible();
    const viewItems = viewsMenu.getByRole("menuitem");
    const viewCount = await viewItems.count();
    if (viewCount >= 2) {
      await page.keyboard.press("ArrowDown");
      await expect(viewItems.nth(1)).toHaveAttribute("data-active", "true");
    }
    await page.keyboard.press("Escape");
    await expect(viewsMenu).toBeHidden();

    await page.keyboard.press("?");
    const shortcutModal = page.getByTestId("shortcut-modal");
    await expect(shortcutModal).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(shortcutModal).toBeHidden();

    await page.keyboard.press("i");
    expect((await getState()).inspectorVisible).toBe(false);
    await page.keyboard.press("i");
    expect((await getState()).inspectorVisible).toBe(true);

    // Minimap radar: visible by default, clickable to pan camera, toggleable via M and TopBar button
    const mmBefore = await getState();
    expect(mmBefore.minimapVisible).toBe(true);
    expect(mmBefore.minimapRect).not.toBeNull();
    const canvasBox = await page.getByTestId("unfurl-canvas").boundingBox();
    expect(canvasBox).not.toBeNull();
    await page.mouse.click(
      canvasBox!.x + mmBefore.minimapRect!.x + mmBefore.minimapRect!.width * 0.85,
      canvasBox!.y + mmBefore.minimapRect!.y + mmBefore.minimapRect!.height * 0.2,
    );
    await page.waitForTimeout(80);
    const mmAfterClick = await getState();
    expect(
      Math.hypot(
        mmAfterClick.camera!.panX - mmBefore.camera!.panX,
        mmAfterClick.camera!.panY - mmBefore.camera!.panY,
      ),
    ).toBeGreaterThan(20);

    await page.keyboard.press("m");
    const mmHidden = await getState();
    expect(mmHidden.minimapVisible).toBe(false);
    expect(mmHidden.minimapRect).toBeNull();

    await page.getByTestId("minimap-toggle").click();
    const mmRestored = await getState();
    expect(mmRestored.minimapVisible).toBe(true);
    expect(mmRestored.minimapRect).not.toBeNull();

    // Precision trackpad vertical scroll (deltaX=0, small deltaY=14) pans panY without accidental zoom;
    // touch-action: none prevents browser scroll/pinch hijack
    const touchAction = await page
      .getByTestId("unfurl-canvas")
      .evaluate((el) => getComputedStyle(el).touchAction);
    expect(touchAction).toBe("none");

    const camBeforeWheel = (await getState()).camera!;
    await page.mouse.move(
      canvasBox!.x + canvasBox!.width * 0.5,
      canvasBox!.y + canvasBox!.height * 0.5,
    );
    await page.mouse.wheel(0, 14);
    await page.waitForTimeout(80);
    const camAfterTrackpadPan = (await getState()).camera!;
    expect(camAfterTrackpadPan.zoom).toBeCloseTo(camBeforeWheel.zoom, 4);
    expect(camAfterTrackpadPan.panY).toBeLessThan(camBeforeWheel.panY - 5);

    await page.keyboard.press("Shift+C");
    await waitForCanvasReady(page);
    expect((await getState()).expandedIds).toEqual([]);

    expect(errors).toEqual([]);
  });

  test("isolates keyboard events to focused canvas when mounted via mountUnfurl({ keyboardScope: 'element' })", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    await page.goto("/");
    await waitForCanvasReady(page);

    // Mount a secondary embedded canvas using keyboardScope: 'element' plus an outside host button
    await page.evaluate(async () => {
      const api = (window as unknown as {
        __UNFURL_TEST_API__: {
          getModel: () => unknown;
          mountEmbedded: (
            canvas: HTMLCanvasElement,
            model: unknown,
            keyboardScope?: "element" | "window" | "none",
          ) => {
            waitForIdle: () => Promise<void>;
            getCamera: () => { panX: number; panY: number; zoom: number } | null;
            getSnapshot: () => {
              selectedNodeId: string | null;
              state: { expandedIds: Set<string> };
            };
            destroy: () => void;
          };
        };
      }).__UNFURL_TEST_API__;

      const hostBtn = document.createElement("button");
      hostBtn.id = "host-outside-btn";
      hostBtn.textContent = "Host Button";
      hostBtn.style.cssText =
        "position:fixed;top:12px;left:12px;z-index:9999;width:100px;height:32px;";
      document.body.appendChild(hostBtn);

      const embeddedCanvas = document.createElement("canvas");
      embeddedCanvas.id = "embedded-canvas";
      embeddedCanvas.style.cssText =
        "position:fixed;bottom:16px;right:16px;width:420px;height:280px;z-index:9999;";
      document.body.appendChild(embeddedCanvas);

      const session = api.mountEmbedded(
        embeddedCanvas,
        api.getModel(),
        "element",
      );
      await session.waitForIdle();
      (window as unknown as { __EMBED_SESSION__: typeof session }).__EMBED_SESSION__ =
        session;
    });
    await page.waitForTimeout(260);

    // 1. Focus an outside host element -> embedded canvas must IGNORE ArrowRight & Tab
    await page.locator("#host-outside-btn").focus();
    const beforeUnfocused = await page.evaluate(() => {
      const s = (window as unknown as {
        __EMBED_SESSION__: {
          getCamera: () => { panX: number; panY: number; zoom: number } | null;
          getSnapshot: () => { selectedNodeId: string | null };
        };
      }).__EMBED_SESSION__;
      return {
        cam: s.getCamera(),
        selected: s.getSnapshot().selectedNodeId,
        tabIndex: document.getElementById("embedded-canvas")?.tabIndex ?? -1,
      };
    });
    expect(beforeUnfocused.tabIndex).toBe(0);

    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Tab");
    await page.waitForTimeout(80);

    const afterUnfocused = await page.evaluate(() => {
      const s = (window as unknown as {
        __EMBED_SESSION__: {
          getCamera: () => { panX: number; panY: number; zoom: number } | null;
          getSnapshot: () => { selectedNodeId: string | null };
        };
      }).__EMBED_SESSION__;
      return { cam: s.getCamera(), selected: s.getSnapshot().selectedNodeId };
    });
    expect(afterUnfocused.cam!.panX).toBeCloseTo(beforeUnfocused.cam!.panX, 2);
    expect(afterUnfocused.selected).toBeNull();

    // 2. Focus embedded canvas -> ArrowRight pans embedded camera and Tab focuses a node
    await page.locator("#embedded-canvas").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Tab");
    await page.waitForTimeout(80);

    const afterFocused = await page.evaluate(() => {
      const s = (window as unknown as {
        __EMBED_SESSION__: {
          getCamera: () => { panX: number; panY: number; zoom: number } | null;
          getSnapshot: () => { selectedNodeId: string | null };
          destroy: () => void;
        };
      }).__EMBED_SESSION__;
      const res = {
        cam: s.getCamera(),
        selected: s.getSnapshot().selectedNodeId,
      };
      s.destroy();
      document.getElementById("embedded-canvas")?.remove();
      document.getElementById("host-outside-btn")?.remove();
      return res;
    });
    expect(afterFocused.cam!.panX).toBeLessThan(beforeUnfocused.cam!.panX);
    expect(afterFocused.selected).not.toBeNull();
    expect(errors).toEqual([]);
  });

  test("supports multi-hop Blast Radius (A), exact Atomic Path Unfurl (P), and Vector SVG Export modal (X)", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    await page.goto("/");
    await waitForCanvasReady(page);

    // 1. Focus 'customer' via "/" search and trigger Blast Radius via 'A'
    await page.keyboard.press("/");
    await page.getByTestId("cmd-k-input").fill("customer");
    await page.keyboard.press("Enter");
    await waitForCanvasReady(page);

    await page.keyboard.press("a");
    await waitForCanvasReady(page);
    const traceBar = page.getByTestId("trace-status-bar");
    await expect(traceBar).toBeVisible();
    await expect(page.getByTestId("trace-hops-value")).toHaveText("2 hops");

    // Step hops to 3 via "+" button
    await page.getByRole("button", { name: "Increase hops" }).click();
    await waitForCanvasReady(page);
    await expect(page.getByTestId("trace-hops-value")).toHaveText("3 hops");

    // Clear blast radius via Escape (first Esc clears node selection, second Esc clears trace)
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await waitForCanvasReady(page);
    await expect(traceBar).toBeHidden();

    // 2. Open Path Trace modal (P), pick 'customer' -> 'stock_db', and verify Path Unfurl expands real atomic chain
    await page.keyboard.press("p");
    const pathModal = page.getByTestId("path-trace-modal");
    await expect(pathModal).toBeVisible();

    const pathInput = page.getByTestId("path-trace-input");
    await pathInput.fill("customer");
    await page.keyboard.press("Enter");
    await pathInput.fill("stock_db");
    await page.keyboard.press("Enter");
    await waitForCanvasReady(page);

    await expect(pathModal).toBeHidden();
    await expect(traceBar).toBeVisible();
    await expect(traceBar).toContainText("Path Unfurl");

    const pathSnap = await page.evaluate(() => ({
      snap: (window as unknown as {
        __UNFURL_TEST_API__: {
          getSnapshot: () => {
            expandedIds: string[];
            visibleNodeIds: string[];
            trace: { kind: string; fromId?: string; toId?: string } | null;
          };
          exportSvg: () => string | null;
        };
      }).__UNFURL_TEST_API__.getSnapshot(),
      svg: (window as unknown as {
        __UNFURL_TEST_API__: { exportSvg: () => string | null };
      }).__UNFURL_TEST_API__.exportSvg(),
      hash: window.location.hash,
    }));

    expect(pathSnap.snap.trace?.kind).toBe("path");
    expect(pathSnap.snap.expandedIds).toContain("mall");
    expect(pathSnap.snap.expandedIds).toContain("mall.edge");
    expect(pathSnap.snap.expandedIds).toContain("mall.orders");
    expect(pathSnap.snap.expandedIds).toContain("mall.inventory");
    expect(pathSnap.snap.visibleNodeIds).toContain("mall.inventory.stock_db");
    expect(pathSnap.hash).toContain("trace=path");
    expect(pathSnap.svg?.startsWith("<svg ")).toBe(true);

    // 3. Open Export Modal (X) and export Vector SVG
    await page.keyboard.press("x");
    const exportModal = page.getByTestId("export-modal");
    await expect(exportModal).toBeVisible();
    await page.getByTestId("export-svg-btn").click();
    await expect(page.getByTestId("export-status")).toContainText("Exported vector SVG");
    await page.keyboard.press("Escape");
    await expect(exportModal).toBeHidden();

    expect(errors).toEqual([]);
  });
});
