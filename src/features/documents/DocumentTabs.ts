import type { ReaderDocument } from "./DocumentStore";

export class DocumentTabs {
  constructor(
    private readonly container: HTMLElement,
    private readonly onSelect: (id: string) => void,
    private readonly onClose: (id: string) => void,
  ) {}

  render(documents: readonly ReaderDocument[], activeId: string | null): void {
    const scrollLeft = this.container.scrollLeft;
    this.container.replaceChildren();
    this.container.hidden = documents.length === 0;

    for (const item of documents) {
      const tab = document.createElement("div");
      tab.className = "document-tab";
      tab.setAttribute("role", "presentation");

      const selectButton = document.createElement("button");
      selectButton.type = "button";
      selectButton.className = "document-tab-select";
      selectButton.role = "tab";
      selectButton.setAttribute("aria-selected", String(item.id === activeId));
      selectButton.tabIndex = item.id === activeId ? 0 : -1;
      selectButton.title = item.name;
      selectButton.addEventListener("click", () => this.onSelect(item.id));
      selectButton.addEventListener("keydown", (event) => {
        const currentIndex = documents.findIndex((entry) => entry.id === item.id);
        let nextIndex = currentIndex;
        if (event.key === "ArrowRight") {
          nextIndex = (currentIndex + 1) % documents.length;
        } else if (event.key === "ArrowLeft") {
          nextIndex = (currentIndex - 1 + documents.length) % documents.length;
        } else if (event.key === "Home") {
          nextIndex = 0;
        } else if (event.key === "End") {
          nextIndex = documents.length - 1;
        } else {
          return;
        }

        event.preventDefault();
        this.onSelect(documents[nextIndex].id);
        this.container
          .querySelectorAll<HTMLButtonElement>('[role="tab"]')
          .item(nextIndex)
          .focus();
      });

      const name = document.createElement("span");
      name.className = "document-tab-name";
      name.textContent = item.name;
      selectButton.append(name);

      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "document-tab-close";
      closeButton.setAttribute("aria-label", `Close ${item.name}`);
      closeButton.title = `Close ${item.name}`;
      closeButton.innerHTML =
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>';
      closeButton.addEventListener("click", () => this.onClose(item.id));

      tab.append(selectButton, closeButton);
      this.container.append(tab);
    }

    this.container.scrollLeft = scrollLeft;
    this.scrollActiveTabIntoView();
  }

  scrollActiveTabIntoView(): void {
    if (this.container.clientWidth === 0) {
      return;
    }

    const activeTab = this.container.querySelector<HTMLButtonElement>(
      '[aria-selected="true"]',
    );
    if (activeTab) {
      const containerBounds = this.container.getBoundingClientRect();
      const activeBounds =
        activeTab.closest(".document-tab")?.getBoundingClientRect() ??
        activeTab.getBoundingClientRect();
      if (activeBounds.left < containerBounds.left) {
        this.container.scrollLeft -= containerBounds.left - activeBounds.left;
      } else if (activeBounds.right > containerBounds.right) {
        this.container.scrollLeft += activeBounds.right - containerBounds.right;
      }
    }
  }
}
