// The real package reaches for a native view at import time, which Jest has not got.
const React = require('react');

const WebView = props => React.createElement('WebView', props);
module.exports = {__esModule: true, default: WebView, WebView};
