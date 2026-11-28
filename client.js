window.__ModuleLoader__.load({
  id: 'dsh-clew-study',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    return {
      inject: ['slots'],
      apply(ctx) {
        const id = 'clew-study'
        const Icon = ({ size = 18 }) => h('img', {
          src: '/api/clew/clew-mark.svg', alt: '', width: size, height: size,
        })
        const Workspace = () => h('iframe', {
          title: 'Clew', src: '/api/clew/',
          style: { display: 'block', border: 0, width: '100%', height: '100%', minHeight: 0, flex: 1 },
        })
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id, label: 'Clew', order: 45,
        }, Icon))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', id, key: id }, Workspace))
      },
    }
  },
})
