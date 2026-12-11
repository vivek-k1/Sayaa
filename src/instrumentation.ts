export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startLapseSweeper } = await import("./lib/journey/lapse-sweeper");
    startLapseSweeper();
  }
}
