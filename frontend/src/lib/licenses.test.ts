import { expect, test } from 'vitest'
import pkg from '../../package.json'
import thirdParty from '../../../THIRD_PARTY.md?raw'

// Everything bundled into the app is listed with its license (Go modules: docs_test.go).
test.each(Object.keys(pkg.dependencies))('THIRD_PARTY.md lists %s', (name) => {
  expect(thirdParty.toLowerCase()).toContain(name.toLowerCase())
})
