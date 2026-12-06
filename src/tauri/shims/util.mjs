export function promisify(fn) {
  return (...args) => new Promise((resolve, reject) => {
    fn(...args, (error, ...results) => (error ? reject(error) : resolve(results.length > 1 ? results : results[0])))
  })
}

export default { promisify }
