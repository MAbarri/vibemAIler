export default defineNuxtRouteMiddleware(async (to) => {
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
