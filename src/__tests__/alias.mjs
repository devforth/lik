import { registerHooks } from 'node:module'

const SRC = new URL('../', import.meta.url)

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/time-sync') return { url: 'data:text/javascript,export const nowUtc = () => Date.now()', shortCircuit: true }
    if (specifier.startsWith('@/')) return next(new URL(`${specifier.slice(2)}.ts`, SRC).href, context)
    return next(specifier, context)
  },
})
