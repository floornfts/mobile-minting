import { MintContractOptions, MintIngestor, MintIngestorResources } from '../../lib/types/mint-ingestor';
import { MintIngestionErrorName, MintIngestorError } from '../../lib/types/mint-ingestor-error';
import { MintInstructionType, MintTemplate } from '../../lib/types/mint-template';
import { MintTemplateBuilder } from '../../lib/builder/mint-template-builder';
import { fromContract, fromUrl, lookup } from './offchain-metadata';
import { MINT_CONTRACT_ABI } from './abi';

export class HighlightIngestor implements MintIngestor {
  async supportsUrl(resources: MintIngestorResources, url: string): Promise<boolean> {
    return lookup(resources, fromUrl(url)).then(Boolean, () => false);
  }

  async supportsContract(resources: MintIngestorResources, options: MintContractOptions): Promise<boolean> {
    return lookup(resources, fromContract(options)).then(Boolean, () => false);
  }

  async createMintTemplateForUrl(resources: MintIngestorResources, url: string) {
    const ref = fromUrl(url);
    if (!ref) throw new MintIngestorError(MintIngestionErrorName.IncompatibleUrl, 'Invalid Highlight URL');
    return this.build(resources, ref, url);
  }

  async createMintForContract(resources: MintIngestorResources, options: MintContractOptions) {
    return this.build(resources, fromContract(options), options.url);
  }

  private async build(resources: MintIngestorResources, ref?: string, url?: string): Promise<MintTemplate> {
    const result = await lookup(resources, ref).catch((error) => {
      throw new MintIngestorError(
        MintIngestionErrorName.CouldNotResolveMint,
        'Highlight collection lookup failed',
        error,
      );
    });
    if (!result)
      throw new MintIngestorError(MintIngestionErrorName.CouldNotResolveMint, 'No compatible public Highlight sale');
    const { data, sale, chainId, manager, image, tokenId } = result;
    return new MintTemplateBuilder()
      .setMintInstructionType(MintInstructionType.EVM_MINT)
      .setPartnerName('Highlight')
      .setMarketingUrl(url || 'https://highlight.xyz/mint/' + data.collectionId)
      .setName(data.name)
      .setDescription(data.description ?? '')
      .setFeaturedImageUrl(image)
      .setCreator({
        name: data.account?.displayName || data.contract.creatorAddress,
        walletAddress: data.contract.creatorAddress,
      })
      .setMintOutputContract({ chainId, address: data.contract.address, tokenId })
      .setMintInstructions({
        chainId,
        contractAddress: manager,
        contractMethod: 'vectorMint721',
        contractParams: '[' + sale.vector + ', quantity, address]',
        abi: MINT_CONTRACT_ABI,
        priceWei: sale.priceWei,
        // Both quantity-aware simulators multiply this field by the token count.
        mintFeePerTokenWei: sale.priceWei,
        supportsQuantity: true,
      })
      .setAvailableForPurchaseStart(new Date(sale.start))
      .setAvailableForPurchaseEnd(new Date(sale.end))
      .setLiveDate(new Date(Math.max(Date.now(), sale.start)))
      .build();
  }
}
