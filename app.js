
const { Alchemy, Network, Contract } = require('alchemy-sdk');
const retry = require('async-retry');
const _ = require('lodash');
const { ethers } = require('ethers');

const { markets } = require('./markets.js');
const { getSeaportSalePrice } = require('./utils.js');
const { currencies } = require('./currencies.js');
const { transferEventTypes, saleEventTypes } = require('./log_event_types.js');
const { tweet } = require('./tweet');
const abi = require('./abi.json');
const marketsAbi = require('./markets_abi.json');

const alchemy = new Alchemy({
  apiKey: process.env.ALCHEMY_API_KEY,
  network: Network.ETH_MAINNET
});


let lastTransactionHash;

async function monitorContract() {
  const provider = await alchemy.config.getWebSocketProvider();
  
  const contract = new Contract(process.env.CONTRACT_ADDRESS, abi, provider);

  const interface = new ethers.utils.Interface(marketsAbi);

  contract.on('Transfer', async (...params) => {

    const event = params[params.length - 1];

    const transactionHash = event.transactionHash.toLowerCase();

    
    if (transactionHash == lastTransactionHash) {
      return;
    }

    lastTransactionHash = transactionHash;

    
    const receipt = await retry(
      async (bail) => {
        const rec = await alchemy.core.getTransactionReceipt(transactionHash);

        if (rec == null) {
          throw new Error('receipt not found, try again');
        }

        return rec;
      },
      {
        retries: 5,
      }
    );

    const recipient = receipt.to.toLowerCase();

    
    if (!(recipient in markets)) {
      return;
    }

    
    const market = _.get(markets, recipient);

    
    let currency = {
      name: 'ETH',
      decimals: 18,
      threshold: 1,
    };
    let tokens = [];
    let totalPrice = 0;

    for (let log of receipt.logs) {
      const logAddress = log.address.toLowerCase();

      
      if (logAddress in currencies) {
        currency = currencies[logAddress];
      }

      
      if (log.data == '0x' && transferEventTypes.includes(log.topics[0])) {
        const tokenId = ethers.BigNumber.from(log.topics[3]).toString();

        tokens.push(tokenId);
      }

      
      if (logAddress == recipient && saleEventTypes.includes(log.topics[0])) {
        
        const decodedLogData = interface.parseLog({
          data: log.data,
          topics: [...log.topics]
        })?.args;

        if (market?.name == 'Opensea ⚓️') {
          totalPrice = getSeaportSalePrice(decodedLogData);
        } else if (market.name == 'Blur 🟠') {
          totalPrice = Number(ethers.utils.formatUnits(
            decodedLogData.sell.price,
            currency.decimals
          ));
        } else if (market.name == 'X2Y2 ⭕️') {
          totalPrice = Number(ethers.utils.formatUnits(
            decodedLogData.amount,
            currency.decimals
          ));
        } else if (market.name == 'LooksRare 👀💎') {
          totalPrice = Number(ethers.utils.formatUnits(
            decodedLogData.price,
            currency.decimals
          ));
        }
      }
    }

    
    tokens = _.uniq(tokens);
    
    
    totalPrice = _.round(totalPrice * tokens.length, 2);

    
    
    

    
    

    
    const metadata = await alchemy.nft.getNftMetadata(
      process.env.CONTRACT_ADDRESS,
      tokens[0],
      {}
    );

    
    if (tokens.length > 1) {
      tweet(
        `${metadata.title} & other assets bought for ${totalPrice} ${currency.name} on ${
          market.name
        } https://etherscan.io/tx/${transactionHash}`
      );
    } else {
      tweet(
        `${metadata.title} bought for ${totalPrice} ${currency.name} on ${market.name} ${
          market.site
        }${process.env.CONTRACT_ADDRESS}/${tokens[0]}`
      );
    }
  });
}


monitorContract();
