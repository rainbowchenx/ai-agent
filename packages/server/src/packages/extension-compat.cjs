const { createJiti } = require("jiti");
const { wrapCompatModule } = require("./compat-proxy.cjs");

const jiti = createJiti(__filename);
const impl = jiti("./extension-api.ts");

module.exports = wrapCompatModule(impl);
