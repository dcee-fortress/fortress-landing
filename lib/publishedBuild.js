/** Id of the interface that is currently published. It changes only when a new deploy is live. */
export function publishedBuildId() {
  return (
    process.env.VERCEL_DEPLOYMENT_ID ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.RODCROFT_BUILD_ID ||
    "local"
  )
}
