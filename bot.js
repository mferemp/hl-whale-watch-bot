require('dotenv').config();
const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const axios = require('axios');

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID = process.env.DISCORD_GUILD_ID;
const ALERT_CHANNEL_ID = process.env.DISCORD_ALERT_CHANNEL_ID;
const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;
const DASHBOARD_URL = process.env.DASHBOARD_URL || 'https://app.hyperliquid.xyz';
const SURF_API_KEY = process.env.SURF_API_KEY;
const SURF_API_BASE = 'https://api.hyperliquid.xyz/info';

// In-memory wallet registry
const walletRegistry = new Map();

// Slash commands definition
const commands = [
  new SlashCommandBuilder().setName('ping').setDescription('Check bot status'),
  new SlashCommandBuilder().setName('dashboard').setDescription('Get your trading dashboard link'),
  new SlashCommandBuilder().setName('wallet')
    .setDescription('Look up a wallet address')
    .addStringOption(opt => opt.setName('address').setDescription('Wallet address').setRequired(true)),
  new SlashCommandBuilder().setName('addwallet')
    .setDescription('Register a wallet to track')
    .addStringOption(opt => opt.setName('address').setDescription('Wallet address').setRequired(true))
    .addStringOption(opt => opt.setName('label').setDescription('Label for this wallet').setRequired(false)),
  new SlashCommandBuilder().setName('removewallet')
    .setDescription('Remove a tracked wallet')
    .addStringOption(opt => opt.setName('address').setDescription('Wallet address').setRequired(true)),
  new SlashCommandBuilder().setName('directory').setDescription('List all tracked wallets'),
  new SlashCommandBuilder().setName('whales').setDescription('Show top whale positions on Hyperliquid'),
  new SlashCommandBuilder().setName('positions')
    .setDescription('Get open positions for a wallet')
    .addStringOption(opt => opt.setName('address').setDescription('Wallet address').setRequired(true)),
  new SlashCommandBuilder().setName('pnl')
    .setDescription('Get PnL for a wallet')
    .addStringOption(opt => opt.setName('address').setDescription('Wallet address').setRequired(true)),
  new SlashCommandBuilder().setName('funding').setDescription('Show current funding rates'),
  new SlashCommandBuilder().setName('price')
    .setDescription('Get current price of an asset')
    .addStringOption(opt => opt.setName('asset').setDescription('Asset symbol e.g. BTC, ETH').setRequired(true)),
  new SlashCommandBuilder().setName('help').setDescription('Show all available commands'),
].map(cmd => cmd.toJSON());

// Register slash commands
async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    console.log('Registering slash commands...');
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log('Slash commands registered successfully.');
  } catch (err) {
    console.error('Failed to register commands:', err);
  }
}

// Hyperliquid API helpers
async function hlPost(body) {
  const res = await axios.post(SURF_API_BASE, body, { headers: { 'Content-Type': 'application/json' } });
  return res.data;
}

async function getPositions(address) {
  return hlPost({ type: 'clearinghouseState', user: address });
}

async function getAllMids() {
  return hlPost({ type: 'allMids' });
}

async function getMetaAndAssetCtxs() {
  return hlPost({ type: 'metaAndAssetCtxs' });
}

// Discord client
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once('ready', async () => {
  console.log(`Bot online as ${client.user.tag}`);
  await registerCommands();
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const { commandName } = interaction;

  try {
    if (commandName === 'ping') {
      await interaction.reply({ embeds: [new EmbedBuilder().setColor(0x00ff88).setTitle('Pong!').setDescription('Bot is online and watching the whales.').setTimestamp()] });

    } else if (commandName === 'dashboard') {
      await interaction.reply({ embeds: [new EmbedBuilder().setColor(0x0099ff).setTitle('Trading Dashboard').setDescription(`[Open Dashboard](${DASHBOARD_URL})`).setTimestamp()], ephemeral: true });

    } else if (commandName === 'wallet') {
      const address = interaction.options.getString('address');
      await interaction.deferReply();
      const data = await getPositions(address);
      const marginSummary = data.marginSummary || {};
      const embed = new EmbedBuilder()
        .setColor(0xf4a460)
        .setTitle(`Wallet: ${address.slice(0,6)}...${address.slice(-4)}`)
        .addFields(
          { name: 'Account Value', value: `$${parseFloat(marginSummary.accountValue || 0).toLocaleString()}`, inline: true },
          { name: 'Total Margin Used', value: `$${parseFloat(marginSummary.totalMarginUsed || 0).toLocaleString()}`, inline: true },
          { name: 'Total PnL', value: `$${parseFloat(marginSummary.totalRawUsd || 0).toLocaleString()}`, inline: true }
        ).setTimestamp();
      await interaction.editReply({ embeds: [embed] });

    } else if (commandName === 'addwallet') {
      const address = interaction.options.getString('address');
      const label = interaction.options.getString('label') || address.slice(0,8);
      walletRegistry.set(address.toLowerCase(), { address, label, addedBy: interaction.user.id, addedAt: Date.now() });
      await interaction.reply({ embeds: [new EmbedBuilder().setColor(0x00ff00).setTitle('Wallet Added').setDescription(`Tracking **${label}** (${address.slice(0,6)}...${address.slice(-4)})`).setTimestamp()], ephemeral: true });

    } else if (commandName === 'removewallet') {
      const address = interaction.options.getString('address');
      const removed = walletRegistry.delete(address.toLowerCase());
      await interaction.reply({ embeds: [new EmbedBuilder().setColor(removed ? 0xff4444 : 0x888888).setTitle(removed ? 'Wallet Removed' : 'Wallet Not Found').setDescription(removed ? `Stopped tracking ${address.slice(0,6)}...${address.slice(-4)}` : 'That wallet was not in the registry.').setTimestamp()], ephemeral: true });

    } else if (commandName === 'directory') {
      if (walletRegistry.size === 0) {
        await interaction.reply({ embeds: [new EmbedBuilder().setColor(0x888888).setTitle('Wallet Directory').setDescription('No wallets tracked yet. Use `/addwallet` to add one.')], ephemeral: true });
        return;
      }
      const list = [...walletRegistry.values()].map((w, i) => `${i+1}. **${w.label}** — \`${w.address.slice(0,6)}...${w.address.slice(-4)}\``).join('\n');
      await interaction.reply({ embeds: [new EmbedBuilder().setColor(0x0099ff).setTitle(`Wallet Directory (${walletRegistry.size})`).setDescription(list).setTimestamp()], ephemeral: true });

    } else if (commandName === 'positions') {
      const address = interaction.options.getString('address');
      await interaction.deferReply();
      const data = await getPositions(address);
      const positions = data.assetPositions || [];
      if (positions.length === 0) {
        await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x888888).setTitle('No Open Positions').setDescription('This wallet has no open positions.')] });
        return;
      }
      const fields = positions.slice(0, 10).map(p => ({
        name: p.position.coin,
        value: `Size: ${p.position.szi} | Entry: $${parseFloat(p.position.entryPx || 0).toFixed(2)} | PnL: $${parseFloat(p.position.unrealizedPnl || 0).toFixed(2)}`,
        inline: false
      }));
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x00ff88).setTitle(`Positions: ${address.slice(0,6)}...${address.slice(-4)}`).addFields(fields).setTimestamp()] });

    } else if (commandName === 'pnl') {
      const address = interaction.options.getString('address');
      await interaction.deferReply();
      const data = await getPositions(address);
      const positions = data.assetPositions || [];
      const totalPnl = positions.reduce((sum, p) => sum + parseFloat(p.position.unrealizedPnl || 0), 0);
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(totalPnl >= 0 ? 0x00ff00 : 0xff4444).setTitle(`PnL: ${address.slice(0,6)}...${address.slice(-4)}`).setDescription(`Unrealized PnL: **$${totalPnl.toFixed(2)}**`).setTimestamp()] });

    } else if (commandName === 'whales') {
      await interaction.deferReply();
      const data = await getMetaAndAssetCtxs();
      const [meta, assetCtxs] = data;
      const topByOI = assetCtxs
        .map((ctx, i) => ({ coin: meta.universe[i]?.name, oi: parseFloat(ctx.openInterest || 0) * parseFloat(ctx.markPx || 0) }))
        .sort((a, b) => b.oi - a.oi)
        .slice(0, 10);
      const fields = topByOI.map(a => ({ name: a.coin, value: `OI: $${(a.oi / 1e6).toFixed(1)}M`, inline: true }));
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0xf4a460).setTitle('Top Whale Markets by Open Interest').addFields(fields).setTimestamp()] });

    } else if (commandName === 'funding') {
      await interaction.deferReply();
      const data = await getMetaAndAssetCtxs();
      const [meta, assetCtxs] = data;
      const topFunding = assetCtxs
        .map((ctx, i) => ({ coin: meta.universe[i]?.name, rate: parseFloat(ctx.funding || 0) }))
        .sort((a, b) => Math.abs(b.rate) - Math.abs(a.rate))
        .slice(0, 10);
      const fields = topFunding.map(a => ({ name: a.coin, value: `${(a.rate * 100).toFixed(4)}%/hr`, inline: true }));
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x9b59b6).setTitle('Top Funding Rates').addFields(fields).setTimestamp()] });

    } else if (commandName === 'price') {
      const asset = interaction.options.getString('asset').toUpperCase();
      await interaction.deferReply();
      const mids = await getAllMids();
      const price = mids[asset];
      if (!price) {
        await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0xff4444).setTitle('Asset Not Found').setDescription(`No price found for **${asset}**`)] });
        return;
      }
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x0099ff).setTitle(`${asset} Price`).setDescription(`**$${parseFloat(price).toLocaleString()}**`).setTimestamp()] });

    } else if (commandName === 'help') {
      const helpText = [
        '`/ping` — Bot status',
        '`/dashboard` — Get dashboard link',
        '`/price <asset>` — Current price',
        '`/wallet <address>` — Wallet overview',
        '`/positions <address>` — Open positions',
        '`/pnl <address>` — Unrealized PnL',
        '`/addwallet <address> [label]` — Track a wallet',
        '`/removewallet <address>` — Stop tracking',
        '`/directory` — List tracked wallets',
        '`/whales` — Top markets by open interest',
        '`/funding` — Top funding rates',
      ].join('\n');
      await interaction.reply({ embeds: [new EmbedBuilder().setColor(0x00ff88).setTitle('HL Whale Watch Bot — Commands').setDescription(helpText)], ephemeral: true });
    }
  } catch (err) {
    console.error(`Error in /${commandName}:`, err.message);
    const msg = { embeds: [new EmbedBuilder().setColor(0xff4444).setTitle('Error').setDescription('Something went wrong. Please try again.')] };
    if (interaction.deferred) await interaction.editReply(msg);
    else await interaction.reply({ ...msg, ephemeral: true });
  }
});

client.login(TOKEN);
