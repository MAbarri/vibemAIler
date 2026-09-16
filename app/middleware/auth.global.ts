// Pages visited by external, unauthenticated recipients (not app operators) —
// no login exists for them, and they must never be bounced to /login.
const PUBLIC_PATHS = ['/unsubscribe', '/preferences']

export default defineNuxtRouteMiddleware(async (to) => {
  if (PUBLIC_PATHS.includes(to.path)) return

  const { loggedIn, fetch } = useUserSession()

  // Session state is populated client-side on first load; make sure it's fresh
  // before deciding, since a hard refresh starts with loggedIn === false.
  if (import.meta.client && !loggedIn.value) {
    await fetch()
  }

  if (to.path === '/login') {
    if (loggedIn.value) return navigateTo('/')
    return
  }

  if (!loggedIn.value) {
    return navigateTo('/login')
  }
})
