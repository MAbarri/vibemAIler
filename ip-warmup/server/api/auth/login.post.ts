export default defineEventHandler(async (event) => {
  const { username, password } = await readBody<{ username?: string, password?: string }>(event)
  const config = useRuntimeConfig()

  if (!username || !password || username !== config.adminUser || password !== config.adminPass) {
    throw createError({ statusCode: 401, statusMessage: 'Invalid username or password' })
  }

  await setUserSession(event, {
    user: { username },
  })

  return { ok: true }
})
