export function watchDevicePixelRatio(onChange: () => void): () => void {
    let stop = (): void => {};
    const arm = (): void => {
        const query = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
        const listener = (): void => {
            query.removeEventListener('change', listener);
            onChange();
            arm();
        };
        query.addEventListener('change', listener);
        stop = () => query.removeEventListener('change', listener);
    };
    arm();
    return () => stop();
}
