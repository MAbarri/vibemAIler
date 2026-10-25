export default defineAppConfig({
  ui: {
    card: {
      slots: {
        root: 'shrink-0',
        header: 'px-4 py-2.5 sm:px-4',
        body: 'p-4 sm:p-4',
        footer: 'px-4 py-2.5 sm:px-4',
      },
    },
    dashboardPanel: {
      slots: {
        body: 'flex flex-col gap-3 flex-1 min-h-0 overflow-y-auto p-3 sm:p-4',
      },
    },
    dashboardNavbar: {
      slots: {
        root: 'h-12 shrink-0 flex items-center justify-between border-b border-default px-3 sm:px-4 gap-1.5',
      },
    },
    dashboardSidebar: {
      slots: {
        header: 'h-12 shrink-0 flex items-center gap-1.5 px-3',
        body: 'flex flex-col gap-3 flex-1 min-h-0 overflow-y-auto px-3 py-2',
        footer: 'shrink-0 flex items-center gap-1.5 px-3 py-2',
      },
    },
  },
})
