import { expect } from 'chai';
import { HighlightIngestor } from '../../src/ingestors/highlight';
import { MintIngestorResources } from '../../src/lib/types/mint-ingestor';
import { EVMMintInstructions } from '../../src/lib/types/mint-template';

const address = '0x0e5dde3de7cf2761d8a81ee68f48410425e2dbba';
const ingestor = new HighlightIngestor();
function fixture(chainId = 8453) {
  const sale = {
    status: 'Live',
    lifecycle: 'Live',
    accessMode: 'PUBLIC',
    type: 'FIXED_PRICE',
    paused: false,
    vectorId: '1176',
    startAt: '2024-07-03T21:33:00.000Z',
    endAt: null,
    price: '0',
    customMintFee: null,
    currency: { chainId, type: 'NATIVE', decimals: 18, symbol: 'ETH', mintFee: '0.0008' },
  };
  const data = {
    collectionId: chainId + ':' + address + ':0',
    highlightId: '019f5ddf-587f-76ee-b2e7-25b9e5f6eefc',
    name: 'Based Fren$',
    status: 'Live',
    contract: { address, chainId, standard: 'ERC721', creatorAddress: '0xf5977a695e85d3046ed8ce03dd3b562e40532200' },
    account: { displayName: 'Nxsh' },
    logoMedia: {
      locations: [{ role: 'Origin', provider: 'R2', status: 'Succeeded', reference: 'main/image/art.png' }],
    },
    sales: [sale],
  };
  const calls: string[] = [];
  const resources = {
    fetcher: {
      get: async (url: string) => {
        calls.push(url);
        return { data };
      },
    },
  } as unknown as MintIngestorResources;
  return {
    data,
    resources,
    calls,
    sale,
    options: { chainId, contractAddress: address },
    url: 'https://highlight.xyz/mint/base:' + address,
  };
}

describe('Highlight REST collections', () => {
  it('uses one request for a Base series, preserving creator, image, fee and vector', async () => {
    const { resources, url, calls } = fixture();
    const t = await ingestor.createMintTemplateForUrl(resources, url + '/?ref=app');
    expect(calls).to.deep.equal(['https://api.highlight.xyz/collection/base:' + address]);
    const m = t.mintInstructions as EVMMintInstructions;
    expect(m.contractAddress).to.equal('0x8087039152c472Fa74F47398628fF002994056EA');
    expect(m.contractParams).to.equal('[1176, quantity, address]');
    expect(m.priceWei).to.equal('800000000000000');
    expect(t.creator?.name).to.equal('Nxsh');
    expect(t.featuredImageUrl).to.equal('https://highlight-creator-assets.highlight.xyz/main/image/art.png');
    expect(t.availableForPurchaseStart?.getTime()).to.equal(1720042380000);
  });
  it('routes Ethereum independently and adds fractional fees exactly above Number precision', async () => {
    const { resources, sale, options } = fixture(1);
    sale.price = '0.139000000000000001';
    const t = await ingestor.createMintForContract(resources, options);
    const m = t.mintInstructions as EVMMintInstructions;
    expect(m.contractAddress).to.equal('0x1bf979282181f2b7a640d17aB5D2e25125F2de5e');
    expect(m.chainId).to.equal(1);
    expect(t.mintOutputContract?.chainId).to.equal(1);
    expect(m.priceWei).to.equal('139800000000000001');
    expect(m.supportsQuantity).to.equal(true);
    expect(BigInt(m.mintFeePerTokenWei) * 3n).to.equal(419400000000000003n);
  });
  for (const [chainId, network] of [
    [8453, 'base'],
    [1, 'ethereum'],
  ] as const) {
    it('accepts ' + network + ' responses for numeric requests and rejects the wrong network', async () => {
      const { resources, data, options } = fixture(chainId);
      data.collectionId = network + ':' + address + ':0';
      const template = await ingestor.createMintForContract(resources, options);
      expect(template.mintOutputContract?.chainId).to.equal(chainId);
      data.collectionId = (chainId === 1 ? 'base' : 'ethereum') + ':' + address + ':0';
      expect(await ingestor.supportsContract(resources, options)).to.equal(false);
    });
  }
  it('includes the full sale price when the custom fee is zero', async () => {
    const { resources, sale, options } = fixture();
    Object.assign(sale, { price: '0.002', customMintFee: '0' });
    const t = await ingestor.createMintForContract(resources, options);
    expect((t.mintInstructions as EVMMintInstructions).mintFeePerTokenWei).to.equal('2000000000000000');
  });
  it('preserves explicit ERC1155 editions and rejects sibling editions', async () => {
    const { resources, data, options } = fixture();
    data.contract.standard = 'ERC1155';
    data.collectionId = '8453:' + address + ':8';
    const t = await ingestor.createMintForContract(resources, { ...options, tokenId: '8' });
    expect(t.mintOutputContract?.tokenId).to.equal(8);
    expect(await ingestor.supportsContract(resources, { ...options, tokenId: '2' })).to.equal(false);
    expect(await ingestor.supportsContract(resources, options)).to.equal(false);
  });
  it('resolves UUIDs and skips gated vectors even if listed first', async () => {
    const { resources, data, sale } = fixture();
    data.sales.unshift({ ...sale, accessMode: 'GATED', vectorId: '9' });
    const t = await ingestor.createMintTemplateForUrl(resources, 'https://www.highlight.xyz/mint/' + data.highlightId);
    expect((t.mintInstructions as EVMMintInstructions).contractParams).to.equal('[1176, quantity, address]');
  });
  it('rejects foreign hosts, malformed paths and unsupported networks before fetching', async () => {
    const { resources, options, calls } = fixture();
    for (const ref of [
      'https://highlight.xyz.example.org/mint/base:' + address,
      'https://highlight.xyz/mint/%2F',
      'bad',
    ])
      expect(await ingestor.supportsUrl(resources, ref)).to.equal(false);
    expect(await ingestor.supportsContract(resources, { ...options, chainId: 10 })).to.equal(false);
    expect(calls).to.have.length(0);
  });
  for (const change of [
    { paused: true },
    { lifecycle: 'SoldOut' },
    { vectorId: '0x1234' },
    { type: 'AUCTION' },
    { price: '1e6' },
    { gateId: 'private' },
    { endAt: '2020-01-01T00:00:00Z' },
    { currency: { symbol: 'USDC' } },
  ]) {
    it('excludes incompatible sale ' + JSON.stringify(change), async () => {
      const { resources, sale, url } = fixture();
      Object.assign(sale, change);
      expect(await ingestor.supportsUrl(resources, url)).to.equal(false);
    });
  }
  it('prevents a response for another chain from becoming a template', async () => {
    const { resources, url } = fixture(1);
    expect(await ingestor.supportsUrl(resources, url)).to.equal(false);
  });
  it('preserves the upstream failure for creation but returns false for discovery', async () => {
    const { resources, url } = fixture();
    const cause = new Error('offline');
    resources.fetcher.get = async () => {
      throw cause;
    };
    expect(await ingestor.supportsUrl(resources, url)).to.equal(false);
    const error = await ingestor.createMintTemplateForUrl(resources, url).catch((e) => e);
    expect(error.cause).to.equal(cause);
  });
});

describe('Highlight media and RPC-free integration', () => {
  it('uses the media UUID for new uploads rather than the internal R2 path', async () => {
    const { resources, data, url } = fixture();
    const id = '5c95dac2-5274-4573-a671-e759b7e287ea';
    Object.assign(data.logoMedia, { id });
    data.logoMedia.locations[0].reference = 'collections/' + id + '/cover.png';
    expect((await ingestor.createMintTemplateForUrl(resources, url)).featuredImageUrl).to.equal(
      'https://assets.highlight.xyz/' + id,
    );
  });

  // These public sales can eventually close. No wallet or transaction is involved.
  if (process.env.HIGHLIGHT_LIVE === '1') {
    for (const ref of [
      'base:' + address,
      '8453:0x9ed2fd117cd0a7e3738157d2e3e838ecd40d9b4d:8',
      '8453:0x8abe1b97108802de413b5e49f8426ab1d52d8572:0',
      '1:0xd5b487d9ccc21ba14c3464653cad43b75a93ec0f:0',
    ]) {
      it('loads public collection ' + ref, async function () {
        this.timeout(25000);
        const { default: axios } = await import('axios');
        const resources = {
          fetcher: axios.create({ timeout: 15000, adapter: process.env.HIGHLIGHT_ADAPTER || 'http' }),
        } as MintIngestorResources;
        const template = await ingestor.createMintTemplateForUrl(resources, 'https://highlight.xyz/mint/' + ref);
        expect(template.mintOutputContract?.address.toLowerCase()).to.equal(ref.split(':')[1]);
        expect((template.mintInstructions as EVMMintInstructions).chainId).to.equal(ref.startsWith('1:') ? 1 : 8453);
      });
    }
  }
});
