// Whether the system asks for reduced motion. Nothing animates in a loop then:
// a component puts its looping animation on the class `loop`, and adds that
// class only while motion.reduced is false; the state it shows stays in its shape.

const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

export const motion = $state({ reduced: query?.matches ?? false })

query?.addEventListener('change', (e) => (motion.reduced = e.matches))
