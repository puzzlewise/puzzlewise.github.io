export interface ToolbarButtonOptions {
    container: HTMLElement;
    className: string;
    label: string;
    icon: SVGElement;
    onClick: () => void;
}

export function createToolbarButton(options: ToolbarButtonOptions): () => void {
    const { container, className, label, icon, onClick } = options;

    const button = document.createElement('button');
    button.className = className;
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.appendChild(icon);

    button.addEventListener('click', onClick);
    container.appendChild(button);

    return () => {
        button.removeEventListener('click', onClick);
        button.remove();
    };
}
