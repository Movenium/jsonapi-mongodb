var jwt = require('jsonwebtoken')

const verifyOptions = { algorithms: ['RS256'] }

// Verify with the primary key. Retry with the second key only when the primary
// signature does not match; expiry, nbf, malformed, algorithm and key-material errors
// are rethrown.
// An unset or empty second key keeps single-key behaviour.
function verifyToken(token, publicKey, publicKey2) {
    try {
        return jwt.verify(token, publicKey, verifyOptions)
    } catch (err) {
        const invalidSignature = err instanceof jwt.JsonWebTokenError && err.message === 'invalid signature'
        if (!publicKey2 || !invalidSignature) throw err
        return jwt.verify(token, publicKey2, verifyOptions)
    }
}

module.exports = verifyToken
