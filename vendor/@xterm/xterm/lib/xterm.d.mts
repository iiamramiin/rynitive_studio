// Narrow local declarations for the bundled browser runtime.
export class Terminal {
  constructor(options: {
    fontFamily: string
    fontSize: number
    cursorBlink: boolean
    scrollback: number
    theme: Record<string, string>
    linkHandler: { activate(): void; allowNonHttpProtocols: boolean }
  })
  cols: number
  rows: number
  options: { disableStdin: boolean }
  open(element: HTMLElement): void
  focus(): void
  clear(): void
  dispose(): void
  write(data: string, callback?: () => void): void
  resize(cols: number, rows: number): void
  onData(callback: (data: string) => void): void
  hasSelection(): boolean
  attachCustomKeyEventHandler(callback: (event: KeyboardEvent) => boolean): void
}
