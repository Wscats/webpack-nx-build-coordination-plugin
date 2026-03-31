import { watch, WatchOptions } from 'chokidar';
import { execSync } from 'child_process';

/** Minimum sleep duration in ms for coordination polling. */
const COORDINATION_POLL_MS = 50;

/**
 * Webpack plugin that coordinates builds between Nx and webpack dev server.
 * Watches buildable library source files and triggers Nx builds when changes
 * are detected, while ensuring mutual exclusion with webpack compilation.
 */
export class WebpackNxBuildCoordinationPlugin {
  private currentlyRunning: 'none' | 'nx-build' | 'webpack-build' = 'none';

  constructor(
    private readonly buildCmd: string | (() => string),
    private readonly projectsFolderToWatch: string,
    private readonly options?: WatchOptions
  ) {
    this.buildChangedProjects();
    this.startWatchingBuildableLibs();
  }

  /** Register webpack compiler hooks for build coordination. */
  apply(compiler: any): void {
    compiler.hooks.beforeCompile.tapPromise(
      'IncrementalDevServerPlugin',
      async () => {
        while (this.currentlyRunning === 'nx-build') {
          await sleep(COORDINATION_POLL_MS);
        }
        this.currentlyRunning = 'webpack-build';
      }
    );
    compiler.hooks.done.tapPromise('IncrementalDevServerPlugin', async () => {
      this.currentlyRunning = 'none';
    });
  }

  /** Start watching buildable library source files for changes. */
  startWatchingBuildableLibs(): void {
    const watcher = watch(this.projectsFolderToWatch, {
      cwd: process.cwd(),
      ignoreInitial: true,
      ...this.options,
    });

    watcher.on('all', () => {
      this.buildChangedProjects();
    });
  }

  /** Run the Nx build command, waiting for any in-progress webpack build. */
  async buildChangedProjects(): Promise<void> {
    while (this.currentlyRunning === 'webpack-build') {
      await sleep(COORDINATION_POLL_MS);
    }
    this.currentlyRunning = 'nx-build';
    try {
      const cmd = typeof this.buildCmd === 'function'
        ? this.buildCmd()
        : this.buildCmd;
      execSync(cmd, { stdio: [0, 1, 2] });
    } catch {
      // Build failure is non-fatal; webpack will pick up changes on next cycle
    }
    this.currentlyRunning = 'none';
  }
}

/** Sleep for the given number of milliseconds. */
function sleep(time: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, time));
}
