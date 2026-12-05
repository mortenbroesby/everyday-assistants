## Why

The iPhone card blocked the provider CDN. The same-origin Royal Gala trial displayed a photo on the affected device.

## What Changes

Serve other supported catalogue filenames on the viewer asset domain. Keep provider metadata portable and isolate photo delivery from basket operations.

## Capabilities

### Modified Capabilities

- `nemlig-product-search-viewer`: use the viewer origin for catalogue photos.

## Impact

Public thumbnail traffic consumes Worker requests. Edge and browser caching reduce repeated work.
