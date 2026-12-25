'use strict';

// Temporary: domutils 4 dropped these helpers, but css-select 5 (cheerio 1.2.0) still reads them from here.
// Remove once cheerio and cheerio-select are published with domutils >= 4.1.2.
const { isTag, isCDATA, isText, isComment, isDocument, hasChildren } = require('domhandler');

module.exports = { ...require('domutils-fixed'), isTag, isCDATA, isText, isComment, isDocument, hasChildren };
