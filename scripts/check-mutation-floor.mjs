import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { evaluateMutationFloor } from './mutation-floor.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const reportPath = join(root, 'reports', 'mutation', 'mutation.json')
const baselinePath = join(root, 'evals', 'baselines', 'm1-mutation.json')

export async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    throw new Error(
      `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

export async function main() {
  let report
  let baseline
  try {
    report = await readJson(reportPath)
    baseline = await readJson(baselinePath)
  } catch (error) {
    console.error('mutation floor violated:')
    console.error(`- ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
    return
  }

  const { global, packages, failures } = evaluateMutationFloor(report, baseline)

  if (failures.length > 0) {
    console.error('mutation floor violated:')
    for (const failure of failures) console.error(`- ${failure}`)
    process.exit(1)
  }

  console.log(
    `mutation floor held: global ${global.total.toFixed(2)}% total / ${global.covered.toFixed(2)}% covered`,
  )
  for (const [packageName, floor] of Object.entries(baseline.packages)) {
    const actual = packages[packageName]
    console.log(
      `  ${packageName}: ${actual.total.toFixed(2)}% total / ${actual.covered.toFixed(2)}% covered ` +
        `(floor ${floor.total.toFixed(2)}/${floor.covered.toFixed(2)})`,
    )
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
