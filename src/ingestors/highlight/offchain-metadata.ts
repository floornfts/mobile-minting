import { parseEther } from 'ethers';
import { MintIngestorResources, MintContractOptions } from '../../lib/types/mint-ingestor';

// Verified against GET /config/system-contract?chainId={chainId}&type=MintManager
const managers = new Map<number, string>([
  [1, '0x1bf979282181f2b7a640d17aB5D2e25125F2de5e'],
  [8453, '0x8087039152c472Fa74F47398628fF002994056EA'],
]);

type Sale = {
  type: string;
  status: string;
  lifecycle: string;
  accessMode: string;
  paused: boolean;
  gateId: string | null;
  mechanicId: string | null;
  vectorId: string;
  startAt: string;
  endAt: string | null;
  price: string;
  customMintFee: string | null;
  currency: { chainId: number; type: string; symbol: string; decimals: number; mintFee: string };
};
type Details = {
  highlightId: string;
  collectionId: string;
  status: string;
  name: string;
  description: string | null;
  contract: { chainId: number; address: string; standard: string; creatorAddress: string };
  account: { displayName?: string } | null;
  logoMedia: { id: string; locations: { provider: string; role: string; reference: string; status: string }[] };
  sales: Sale[];
};
const qualified = /^(ethereum|base|1|8453):(0x[a-f0-9]{40})(?::(0|[1-9][0-9]*))?$/i;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const decimal = /^(0|[1-9][0-9]*)(?:\.[0-9]{1,18})?$/;

function networkId(prefix: string): number {
  const network = prefix.toLowerCase();
  return network === 'base' ? 8453 : network === 'ethereum' ? 1 : Number(network);
}

export function fromUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw);
    if (!['https://highlight.xyz', 'https://www.highlight.xyz'].includes(u.origin) || u.username || u.password) return;
    const match = /^\/mint\/([^/]+)\/?$/.exec(u.pathname);
    if (match) return decodeURIComponent(match[1]);
  } catch {
    return;
  }
}

export function fromContract({ chainId, contractAddress, tokenId }: MintContractOptions) {
  if (!managers.has(chainId) || !/^0x[a-f0-9]{40}$/i.test(contractAddress)) return;
  return [chainId, contractAddress, ...(tokenId == null ? [] : [tokenId])].join(':');
}

function resolveSale(s: Sale, chain: number, now: number) {
  if (
    s.type !== 'FIXED_PRICE' ||
    s.status !== 'Live' ||
    s.paused !== false ||
    s.accessMode !== 'PUBLIC' ||
    s.gateId ||
    s.mechanicId ||
    !/^[1-9]\d*$/.test(s.vectorId) ||
    !Number.isSafeInteger(Number(s.vectorId))
  )
    return;
  const c = s.currency;
  if (c?.chainId !== chain || c.type !== 'NATIVE' || c.decimals !== 18 || c.symbol !== 'ETH') return;
  const fee = s.customMintFee ?? c.mintFee;
  if (typeof fee !== 'string' || typeof s.price !== 'string' || !decimal.test(fee) || !decimal.test(s.price)) return;
  const start = Date.parse(s.startAt);
  // The host requires a finite end date even for perpetual sales.
  const end = s.endAt === null ? Date.UTC(2100, 0, 1) : Date.parse(s.endAt);
  if (!(start < end && end > now) || !['Live', 'Scheduled', 'Upcoming'].includes(s.lifecycle)) return;
  const feeWei = parseEther(fee);
  return {
    vector: s.vectorId,
    start,
    end,
    priceWei: (parseEther(s.price) + feeWei).toString(),
  };
}

export async function lookup(resources: MintIngestorResources, ref?: string) {
  if (!ref) return;
  const match = qualified.exec(ref);
  if (!match && !uuid.test(ref)) return;
  const { data } = await resources.fetcher.get<Details>('https://api.highlight.xyz/collection/' + ref);
  const contract = data?.contract;
  if (!contract || data.status !== 'Live' || !data.name || !['ERC721', 'ERC1155'].includes(contract.standard)) return;
  const chainId = contract.chainId;
  const manager = managers.get(chainId);
  const actual = qualified.exec(data.collectionId);
  if (
    !manager ||
    !actual ||
    networkId(actual[1]) !== chainId ||
    actual[2].toLowerCase() !== contract.address.toLowerCase()
  )
    return;
  if (
    match
      ? networkId(match[1]) !== chainId ||
        match[2].toLowerCase() !== contract.address.toLowerCase() ||
        (match[3] ?? '0') !== (actual[3] ?? '0')
      : data.highlightId.toLowerCase() !== ref.toLowerCase()
  )
    return;
  const tokenId = contract.standard === 'ERC1155' ? Number(actual[3]) : undefined;
  if (tokenId !== undefined && !Number.isSafeInteger(tokenId)) return;
  const image = data.logoMedia?.locations.find(
    (l) => l.role === 'Origin' && l.provider === 'R2' && l.status === 'Succeeded',
  );
  if (!image?.reference || !/^0x[a-f0-9]{40}$/i.test(contract.creatorAddress)) return;
  const now = Date.now();
  const sale = data.sales
    .map((s) => resolveSale(s, chainId, now))
    .filter((s): s is NonNullable<typeof s> => s !== undefined)
    .sort((a, b) => Math.max(now, a.start) - Math.max(now, b.start))[0];
  if (!sale) return;
  // Legacy main/ objects are keyed by path. New collection logos are served by media UUID.
  const legacy = image.reference.startsWith('main/');
  if (!legacy && !uuid.test(data.logoMedia.id)) return;
  const url = legacy
    ? 'https://highlight-creator-assets.highlight.xyz/' + image.reference
    : 'https://assets.highlight.xyz/' + data.logoMedia.id;
  return { data, sale, manager, chainId, tokenId, image: url };
}
